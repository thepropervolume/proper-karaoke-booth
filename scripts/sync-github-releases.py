"""Mirror verified TPV download pages into the matching GitHub Releases tab."""
import argparse
import concurrent.futures
from datetime import datetime
import hashlib
from html import escape
import json
import os
import re
import time
from html.parser import HTMLParser
from urllib.error import HTTPError
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

SITE = "https://release.thepropervolume.com"
OWNER = "thepropervolume"
NAMES = {"booth": "KaraBooth", "studio": "KaraStudio"}
VERSION = r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}"
BETA_TAG = rf"v{VERSION}-beta\.[1-9][0-9]{{0,8}}"
COMMIT = r"[a-f0-9]{40}"
FILE = r"[A-Za-z0-9][A-Za-z0-9_.-]{0,159}"
START = "<!-- tpv-hosted-downloads:start -->"
END = "<!-- tpv-hosted-downloads:end -->"
ARCHIVED = "The original installers have been retired from the download site."
GALLERY_START = "<!-- tpv-screenshots:start -->"
GALLERY_END = "<!-- tpv-screenshots:end -->"
LEGACY_ANNUAL_SCREENSHOT = "screenshot-booth-mobile-web-karaoke-wrapped-f76a93b416b4.png"


def corrected_release_display(product, version, beta=False):
    return product == "booth" and version == "1.1.0" and not beta


def display_release_body(product, version, body, beta=False):
    return body.replace("Karaoke Wrapped", "Year in Review") if corrected_release_display(product, version, beta) else body


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request(url, method="GET", headers=None, payload=None, missing=False, maximum=2_000_000):
    data = None if payload is None else json.dumps(payload).encode()
    headers = {"User-Agent": "TPV GitHub release index", "Accept-Encoding": "identity", **(headers or {})}
    if data is not None:
        headers["Content-Type"] = "application/json"
    for attempt in range(3):
        try:
            with build_opener(NoRedirect()).open(Request(url, data=data, headers=headers, method=method), timeout=20) as response:
                result = response.read(maximum + 1)
                if len(result) > maximum:
                    raise ValueError(f"Response exceeded its size bound: {url}")
                return result, response.headers
        except HTTPError as error:
            if missing and error.code == 404:
                return None, {}
            if method not in ("GET", "HEAD") or error.code not in (429, 502, 503, 504) or attempt == 2:
                raise ValueError(f"{method} {url} returned HTTP {error.code}") from None
            time.sleep(1 + attempt)


def json_request(url, **kwargs):
    content, _ = request(url, **kwargs)
    return None if content is None else json.loads(content)


class DownloadPage(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.links = []
        self.heading = ""
        self.heading_parts = None
        self.anchor = None
        self.in_strong = False
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        if tag in ("h2", "summary"):
            self.heading_parts = []
        if tag == "a":
            self.anchor = (dict(attrs).get("href") or "", [], [])
        if tag == "strong":
            self.in_strong = True

    def handle_data(self, data):
        if self.heading_parts is not None:
            self.heading_parts.append(data)
        if self.anchor is not None:
            self.anchor[1].append(data)
            if self.in_strong:
                self.anchor[2].append(data)

    def handle_endtag(self, tag):
        if tag in ("h2", "summary") and self.heading_parts is not None:
            self.heading = " ".join("".join(self.heading_parts).split())
            self.heading_parts = None
        if tag == "strong":
            self.in_strong = False
        if tag == "a" and self.anchor is not None:
            href, text, emphasis = self.anchor
            label = " ".join("".join(emphasis or text).split())
            self.links.append((self.heading, href, label))
            self.anchor = None


def numeric(version):
    return tuple(map(int, version.split(".")))


def index_versions(product, html):
    root = f"{SITE}/{product}/"
    entries = {}
    for _, href, _ in DownloadPage(html).links:
        url = urljoin(root, href)
        match = re.fullmatch(rf"{re.escape(root)}(archive/)?v({VERSION})/(?:RELEASE_NOTES\.md|release-manifest\.json)?", url)
        if match:
            archived, version = match.groups()
            path = f"{root}{archived or ''}v{version}/"
            if entries.get(version, path) != path:
                raise ValueError(f"Conflicting hosted pages for {version}")
            entries[version] = path
    return entries


def release_is_archived(product, version, page):
    if "/archive/" in page:
        return True
    if product != "studio":
        return False
    if page != f"{SITE}/studio/v{version}/":
        raise ValueError(f"Invalid Studio release page for {version}.")
    raw, _ = request(page + "retired-downloads.json", missing=True, maximum=64 * 1024)
    if raw is None:
        return False
    marker = json.loads(raw)
    if not isinstance(marker, dict) or marker.get("version") != version or marker.get("originalManifestUnchanged") is not True:
        raise ValueError(f"Invalid Studio retirement marker for {version}.")
    retained = marker.get("retainedDownloadVersions")
    if (not isinstance(retained, list) or not retained
            or any(not isinstance(item, str) or not re.fullmatch(VERSION, item) for item in retained)
            or len(retained) != len(set(retained)) or version in retained):
        raise ValueError(f"Invalid retained Studio versions for {version}.")
    retired_at = marker.get("retiredAt")
    try:
        if not isinstance(retired_at, str) or datetime.fromisoformat(retired_at).utcoffset() is None:
            raise ValueError()
    except ValueError:
        raise ValueError(f"Invalid Studio retirement date for {version}.") from None
    return True


def archived_versions(product, entries):
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        checks = {version: pool.submit(release_is_archived, product, version, page)
                  for version, page in entries.items()}
        return {version for version, result in checks.items() if result.result()}


def manifest_assets(product, manifest):
    field, key = ("artifacts", "file") if product == "booth" else ("assets", "name")
    assets = {}
    for item in manifest[field]:
        name, size = item[key], item["bytes"]
        if (not re.fullmatch(FILE, name) or name in assets or type(size) is not int or size <= 0
                or not re.fullmatch(r"[a-f0-9]{64}", item["sha256"])):
            raise ValueError("Invalid hosted artifact record.")
        assets[name] = size
    if not assets:
        raise ValueError("Empty hosted release manifest.")
    return assets


def release_links(page_url, html, assets):
    found = {}
    for group, href, label in DownloadPage(html).links:
        url = urljoin(page_url, href)
        name = urlsplit(url).path.rsplit("/", 1)[-1]
        if url == page_url + name and name in assets and name not in found:
            found[name] = (group, label, url, assets[name])
    return found


def studio_fallbacks(html, current, entries, archived=()):
    links = []
    root = f"{SITE}/studio/"
    for heading, href, label in DownloadPage(html).links:
        if heading != "Latest builds for other platforms":
            continue
        url = urljoin(root, href)
        match = re.fullmatch(rf"{re.escape(root)}v({VERSION})/({FILE})", url)
        if match and match[1] != current and match[1] in entries:
            version, name = match.groups()
            if version in archived:
                raise ValueError(f"Studio fallback points to retired downloads: {version}")
            page = entries[version]
            manifest = json_request(page + "release-manifest.json")
            size = manifest_assets("studio", manifest).get(name)
            if manifest["version"] != version or size is None:
                raise ValueError(f"Unverified Studio fallback: {name}")
            links.append((heading, f"{label} (v{version})", url, size))
    return links


def load_release(product, version, page, fallback, beta_tag=None):
    raw, _ = request(page + "release-manifest.json")
    manifest = json.loads(raw)
    commit = manifest.get("sourceCommit", "")
    if manifest.get("version") != version or not re.fullmatch(COMMIT, commit):
        raise ValueError(f"Invalid hosted manifest for {version}")
    if product == "booth" and manifest.get("tag") != (beta_tag or f"v{version}"):
        raise ValueError(f"Unexpected Booth tag for {version}")
    if beta_tag and (product != "booth" or not re.fullmatch(BETA_TAG, beta_tag)
                     or manifest.get("channel") != "beta" or page != f"{SITE}/booth/beta/v{version}/"):
        raise ValueError("Invalid beta release identity.")
    archived = release_is_archived(product, version, page)
    inventory = manifest_assets(product, manifest) if not archived or product == "studio" else {}
    assets = {} if archived else inventory
    html, _ = request(page)
    public = {"release-manifest.json": len(raw), **assets}
    if not archived:
        public.setdefault("SHA256SUMS.txt", None)
    elif product == "studio" and "/archive/" not in page:
        if release_links(page, html.decode(), inventory):
            raise ValueError(f"Archived Studio release still offers installers: {version}")
        public.update({"SHA256SUMS.txt": None, "original-download-page.html.txt": None})
    links = release_links(page, html.decode(), public)
    if set(links) != set(public):
        raise ValueError(f"Unexpected hosted links for {version}: {sorted(set(public) - set(links))}")
    notes = ""
    if product == "booth":
        data, _ = request(page + "RELEASE_NOTES.md", missing=True)
        if data is not None:
            notes = data.decode().strip()
            if archived:
                links["RELEASE_NOTES.md"] = ("Release information", "Release notes", page + "RELEASE_NOTES.md", len(data))
    return commit, archived, notes, [*links.values(), *fallback]


def escape_label(text):
    return re.sub(r"([\\\[\]<>*_])", r"\\\1", text)


def download_block(product, page, archived, links):
    title = "Release archive" if archived else "Downloads"
    lines = [START, f"## {title}", "", f"[Official release page]({page})"]
    if archived:
        lines += ["", ARCHIVED]
    elif product == "booth":
        lines += ["", "[KaraBooth Mobile](https://thepropervolume.com/apps/karabooth/#/mobile)"]
    group = None
    for heading, label, url, _ in links:
        if heading != group:
            group = heading
            lines += ["", f"### {escape_label(heading)}"] if heading else [""]
        lines.append(f"- [{escape_label(label)}]({url})")
    return "\n".join([*lines, END])


def release_body(previous, notes, block):
    previous = (previous or "").strip()
    if START not in previous and END not in previous:
        return "\n\n".join(part for part in (previous or notes, block) if part)
    if previous.count(START) != 1 or previous.count(END) != 1 or previous.index(END) < previous.index(START):
        raise ValueError("Malformed managed download section in a GitHub release.")
    return re.sub(re.escape(START) + r".*?" + re.escape(END), lambda _: block, previous, flags=re.S)


def load_gallery(product, version, commit, beta=False):
    root = f"{SITE}/{product}{'/beta' if beta else ''}/screenshots/{version}/"
    raw, _ = request(root + "screenshots.json", missing=True, maximum=64 * 1024)
    if raw is None:
        return None
    data = json.loads(raw)
    if (data.get("schemaVersion"), data.get("product"), data.get("version"), data.get("sourceCommit")) != (1, product, version, commit):
        raise ValueError("Screenshot gallery release identity differs from the hosted manifest.")
    rows = data.get("screenshots")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 24:
        raise ValueError("Invalid screenshot count.")
    images = {}
    for row in rows:
        name = row.get("file", "")
        size = row.get("bytes")
        text = (row.get("caption", row.get("alt")), row.get("alt"))
        if (not re.fullmatch(rf"screenshot-{product}-[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|png)", name)
                or len(name) > 100 or name in images or type(size) is not int or not 1 <= size <= 8 * 1024 * 1024
                or not re.fullmatch(r"[a-z][a-z0-9-]{0,39}", row.get("platform", ""))
                or not re.fullmatch(r"[a-f0-9]{64}", row.get("sha256", ""))
                or any(not isinstance(value, str) or not value or len(value) > 240
                       or any(ord(character) < 32 for character in value) for value in text)):
            raise ValueError("Invalid screenshot metadata.")
        images[name] = row
    if sum(image["bytes"] for image in images.values()) > 64 * 1024 * 1024:
        raise ValueError("Screenshot gallery exceeds the total size bound.")
    for name, row in images.items():
        url = root + name
        content, headers = request(url, maximum=row["bytes"])
        if len(content) != row["bytes"] or hashlib.sha256(content).hexdigest() != row["sha256"]:
            raise ValueError(f"Screenshot checksum mismatch for {name}.")
        mime = "image/png" if name.endswith(".png") else "image/jpeg"
        if headers.get("Content-Type", "").split(";")[0].strip() != mime:
            raise ValueError(f"Unexpected screenshot content type for {name}.")
    # Every original image must pass verification before the display correction.
    lines = [GALLERY_START, "## Screenshots"]
    for name, row in images.items():
        if corrected_release_display(product, version, beta) and name == LEGACY_ANNUAL_SCREENSHOT:
            continue
        url = root + name
        label = row.get("caption", row["alt"])
        width = 240 if row["platform"].split("-", 1)[0] in {"android", "ios", "mobile"} else 720
        lines.extend(["", f'<p><a href="{url}"><img src="{url}" alt="{escape(row["alt"], quote=True)}" width="{width}"></a><br>{escape(label)}</p>'])
    return "\n".join([*lines, GALLERY_END])


def with_gallery(body, screenshot_block):
    if screenshot_block is None:
        return body
    if GALLERY_START not in body and GALLERY_END not in body:
        return (body.rstrip() + "\n\n" + screenshot_block).lstrip()
    if body.count(GALLERY_START) != 1 or body.count(GALLERY_END) != 1 or body.index(GALLERY_END) < body.index(GALLERY_START):
        raise ValueError("Malformed managed screenshot section in a GitHub release.")
    return re.sub(re.escape(GALLERY_START) + r".*?" + re.escape(GALLERY_END), lambda _: screenshot_block, body, flags=re.S)


def sync_gallery(product, apply, version, commit, token, beta_tag=None):
    manifest = json_request(f"{SITE}/{product}{'/beta' if beta_tag else ''}/v{version}/release-manifest.json")
    if manifest.get("sourceCommit") != commit or manifest.get("version") != version:
        raise ValueError("Hosted manifest differs from the requested screenshot release.")
    api = GitHub(product, token)
    tag = beta_tag or f"v{version}"
    if beta_tag and (manifest.get("tag"), manifest.get("channel")) != (tag, "beta"):
        raise ValueError("Hosted beta release identity differs from the requested beta tag.")
    existing = api.get(f"releases/tags/{tag}")
    if existing.get("draft") or existing.get("immutable") or api.tag_commit(tag) != commit or (beta_tag and not existing.get("prerelease")):
        raise ValueError("An existing mutable release with the exact source tag is required.")
    gallery = load_gallery(product, version, commit, bool(beta_tag))
    if gallery is None:
        raise ValueError("The verified hosted screenshot gallery is missing.")
    body = display_release_body(product, version, with_gallery(existing.get("body") or "", gallery), bool(beta_tag))
    if body != existing.get("body"):
        print(f"Update screenshots for {product} {tag}.", flush=True)
        if apply:
            api.write("PATCH", f"releases/{existing['id']}", {"body": body})


class GitHub:
    def __init__(self, product, token):
        self.root = f"https://api.github.com/repos/{OWNER}/proper-karaoke-{product}/"
        self.headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10"}
        if token:
            self.headers["Authorization"] = f"Bearer {token}"

    def get(self, path, missing=False):
        return json_request(self.root + path, headers=self.headers, missing=missing)

    def write(self, method, path, payload):
        result = json_request(self.root + path, method=method, headers=self.headers, payload=payload)
        time.sleep(1.1)
        return result

    def releases(self):
        result = {}
        for page in range(1, 21):
            entries = self.get(f"releases?per_page=100&page={page}")
            result.update((entry["tag_name"], entry) for entry in entries)
            if len(entries) < 100:
                return result
        raise ValueError("Release inventory exceeded the pagination bound.")

    def tag_commit(self, tag):
        ref = self.get(f"git/ref/tags/{quote(tag)}", missing=True)
        if not ref:
            return None
        for _ in range(8):
            obj = ref["object"]
            if obj["type"] == "commit":
                return obj["sha"]
            if obj["type"] != "tag" or not re.fullmatch(COMMIT, obj["sha"]):
                break
            ref = self.get(f"git/tags/{obj['sha']}")
        raise ValueError(f"Invalid GitHub tag target for {tag}.")


def verify_link(link):
    _, _, url, size = link
    _, headers = request(url, method="HEAD")
    if size is not None and int(headers.get("Content-Length", -1)) != size:
        raise ValueError(f"Hosted artifact size changed: {url}")


def sync_beta(product, apply, version, expected_commit, token, tag):
    """Publish only the explicitly requested, independently hosted beta."""
    if product != "booth" or not re.fullmatch(BETA_TAG, tag):
        raise ValueError("Invalid Booth beta release tag.")
    page = f"{SITE}/booth/beta/v{version}/"
    manifest = json_request(page + "release-manifest.json")
    if manifest.get("hosting") == "github":
        return sync_gallery(product, apply, version, expected_commit, token, tag)
    commit, archived, notes, links = load_release(product, version, page, [], tag)
    if archived or commit != expected_commit:
        raise ValueError("Hosted beta does not match the requested source commit.")
    gallery = load_gallery(product, version, commit, True)
    if gallery is None:
        raise ValueError("The verified hosted beta screenshot gallery is missing.")
    api = GitHub(product, token)
    existing = api.get(f"releases/tags/{tag}", missing=True)
    target = api.tag_commit(tag)
    if (target and target != commit) or (existing and target != commit):
        raise ValueError(f"Existing {tag} does not point to the verified source commit.")
    if existing and (existing.get("draft") or existing.get("immutable")):
        raise ValueError(f"Review the existing draft or immutable release before updating {tag}.")
    if target is None and api.get(f"git/commits/{commit}", missing=True) is None:
        raise ValueError("Beta source commit is missing from GitHub.")
    intro = f"Beta test release. The application and installer build number is {version}.\n\n{notes}".strip()
    body = release_body(existing.get("body") if existing else None, intro, download_block(product, page, False, links))
    body = with_gallery(body, gallery)
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(verify_link, links))
    if existing and existing.get("prerelease") and existing.get("body") == body:
        print(f"{tag}: verified; unchanged.")
        return
    print(f"{'Update' if existing else 'Create'} {product} {tag} at {commit}", flush=True)
    if not apply:
        return
    changes = {"body": body, "prerelease": True, "make_latest": "false"}
    if existing:
        api.write("PATCH", f"releases/{existing['id']}", changes)
    else:
        api.write("POST", "releases", {**changes, "tag_name": tag, "target_commitish": commit,
                                      "name": f"{NAMES[product]} {tag}", "draft": False})
    published = api.get(f"releases/tags/{tag}")
    if published["draft"] or not published["prerelease"] or published["body"] != body or api.tag_commit(tag) != commit:
        raise ValueError(f"GitHub did not return the verified beta release and tag for {tag}.")


def sync(product, apply, expected_version, expected_commit, token):
    index, _ = request(f"{SITE}/{product}/")
    html = index.decode()
    entries = index_versions(product, html)
    if not entries:
        raise ValueError("No published versions found on the download site.")
    newest = max(entries, key=numeric)
    retired = archived_versions(product, entries)
    if newest in retired:
        raise ValueError("The newest hosted release is already archived.")
    api = GitHub(product, token)
    releases = api.releases()
    versions = set(sorted(entries.keys() - retired, key=numeric)[-5:])
    # Also pick up missed publications and refresh managed entries when their
    # installers have been retired.
    managed = [tag[1:] for tag, row in releases.items() if re.fullmatch("v" + VERSION, tag) and START in (row.get("body") or "")]
    if managed:
        versions.update(version for version in entries if numeric(version) >= min(map(numeric, managed)) and f"v{version}" not in releases)
        versions.update(version for version in managed if version in retired
                        and ARCHIVED not in (releases[f"v{version}"].get("body") or ""))
    if expected_version:
        if expected_version not in entries:
            raise ValueError("The newly published version is missing from the download index.")
        versions.add(expected_version)
    fallback = studio_fallbacks(html, newest, entries, retired) if product == "studio" else []
    pending = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = {version: pool.submit(load_release, product, version, entries[version], fallback if version == newest else [])
                   for version in versions}
        for version in sorted(versions, key=numeric):
            commit, archived, notes, links = futures[version].result()
            if archived != (version in retired):
                raise ValueError(f"Release retirement changed during verification: {version}")
            if version == expected_version and commit != expected_commit:
                raise ValueError(f"The hosted source commit for {version} does not match the release job.")
            tag = f"v{version}"
            existing = releases.get(tag)
            block = download_block(product, entries[version], archived, links)
            body = release_body(existing.get("body") if existing else None, notes, block)
            if not archived:
                body = with_gallery(body, load_gallery(product, version, commit))
                body = display_release_body(product, version, body)
            target = api.tag_commit(tag)
            if (target and target != commit) or (existing and not target):
                raise ValueError(f"Existing {tag} does not point to the verified source commit.")
            if existing and body == existing.get("body"):
                continue
            if existing and (existing["draft"] or existing.get("immutable")):
                raise ValueError(f"Review the existing draft or immutable release before updating {tag}.")
            if target is None and api.get(f"git/commits/{commit}", missing=True) is None:
                raise ValueError(f"Release source commit is missing from GitHub: {commit}")
            pending.append((tag, commit, existing, body, links))
        list(pool.map(verify_link, {link for *_, links in pending for link in links}))

    for tag, commit, existing, body, _ in pending:
        print(f"{'Update' if existing else 'Create'} {product} {tag} at {commit}", flush=True)
        if not apply:
            continue
        if existing:
            api.write("PATCH", f"releases/{existing['id']}", {"body": body})
        else:
            version = tag[1:]
            api.write("POST", "releases", {
                "tag_name": tag, "target_commitish": commit, "name": f"{NAMES[product]} {tag}", "body": body,
                "draft": False, "prerelease": version.startswith("0."), "make_latest": "false" if version.startswith("0.") or version != newest else "true",
            })
        published = api.get(f"releases/tags/{tag}")
        if published["body"] != body or published["draft"] or api.tag_commit(tag) != commit:
            raise ValueError(f"GitHub did not return the planned release and tag for {tag}.")
    print(f"{product}: {len(pending)} release entries {'published or updated' if apply else 'ready'}, {len(versions) - len(pending)} unchanged.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product", choices=NAMES)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--expected-version")
    parser.add_argument("--expected-commit")
    parser.add_argument("--screenshots-only", action="store_true")
    parser.add_argument("--beta-tag")
    args = parser.parse_args()
    if args.expected_version or args.expected_commit or args.screenshots_only or args.beta_tag:
        if not re.fullmatch(VERSION, args.expected_version or "") or not re.fullmatch(COMMIT, args.expected_commit or ""):
            parser.error("Provide both the expected release version and its full commit SHA.")
    if args.beta_tag and (args.product != "booth" or not re.fullmatch(BETA_TAG, args.beta_tag)):
        parser.error("A Booth beta tag must use vMAJOR.MINOR.PATCH-beta.N.")
    token = os.environ.get("GITHUB_TOKEN")
    if args.apply and not token:
        parser.error("GITHUB_TOKEN with permission to publish releases is required for --apply.")
    matched_repository = f"{OWNER}/proper-karaoke-{args.product}"
    if os.environ.get("GITHUB_REPOSITORY", matched_repository) != matched_repository:
        parser.error("The GitHub workflow repository does not match the requested product.")
    action = sync_gallery if args.screenshots_only else sync_beta if args.beta_tag else sync
    common = (args.product, args.apply, args.expected_version, args.expected_commit, token)
    if args.beta_tag:
        action(*common, args.beta_tag)
    else:
        action(*common)


if __name__ == "__main__":
    main()
