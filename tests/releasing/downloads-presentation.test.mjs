import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderDownloads } from '../../scripts/render-downloads.mjs';
import { assertDownloadPageScreenshots } from '../../scripts/upload-booth-release.mjs';

const manifest = {version:'0.10.21', tag:'v0.10.21', sourceCommit:'a'.repeat(40), artifacts:[]};
const booth = 'https://github.com/thepropervolume/proper-karaoke-booth';
const studio = 'https://github.com/thepropervolume/proper-karaoke-studio';
const names = ['Instagram','LinkedIn','Karaoke Nerds','Twitch','YouTube','Spotify','Facebook','GitHub'];

test('hub and generated Booth page share accessible brand links and source links', async () => {
  const hub = await readFile(new URL('../../deploy/booth-downloads/release-index.html', import.meta.url), 'utf8');
  const page = await renderDownloads(manifest, {earlierVersions:['0.10.20','0.10.19','0.10.18','0.10.17']});
  const sprite = await readFile(new URL('../../deploy/booth-downloads/assets/social-icons.svg', import.meta.url), 'utf8');
  for (const html of [hub, page]) {
    assert.match(html, /The Proper Volume Karaoke Booth/);
    assert.match(html, /KaraBooth/);
    assert.ok(html.includes(booth) && html.includes(studio));
    for (const name of names) assert.ok(html.includes(`aria-label="${name}"`), `missing ${name}`);
    for (const id of ['instagram','linkedin','karaokenerds','twitch','youtube','spotify','facebook','github']) {
      assert.ok(html.includes(`/assets/social-icons.svg#${id}`));
      assert.ok(sprite.includes(`id="${id}"`));
    }
  }
});

test('hub leads to the mobile section on latest and versioned Booth pages', async () => {
  const hub = await readFile(new URL('../../deploy/booth-downloads/release-index.html', import.meta.url), 'utf8');
  assert.match(hub, /href="\/booth\/#mobile">Get KaraBooth Mobile<\/a>/);
  for (const versionPage of [false, true]) {
    const html = await renderDownloads(manifest, { versionPage });
    const mobile = html.match(/<section[^>]+id="mobile"[\s\S]*?<\/section>/)?.[0];
    assert.ok(mobile, 'The mobile section must be available by anchor');
    assert.match(mobile, /aria-labelledby="mobile-title"/);
    assert.match(mobile, /<h2 id="mobile-title">Get KaraBooth Mobile<\/h2>/);
    assert.match(mobile, /href="https:\/\/apps\.apple\.com\/app\/id6838505810">Download on the App Store<\/a>/);
    assert.match(mobile, /href="https:\/\/queue\.thepropervolume\.com\/app\/">Open Live Queue in your browser<\/a>/);
    assert.match(mobile, /href="https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.thepropervolume\.karaoke">Get it on Google Play<\/a>/);
    assert.doesNotMatch(mobile, /Android is in Google Play review\./);
  }
});

test('latest page displays five researched releases and retains history', async () => {
  const html = await renderDownloads(manifest, {earlierVersions:['0.10.20','0.10.19','0.10.18','0.10.17'],archivedVersions:['0.10.16']});
  const changelog = html.match(/<section class="card changelog"[\s\S]*?<\/section>/)[0];
  assert.deepEqual([...changelog.matchAll(/<h3>Version ([\d.]+)<\/h3>/g)].map(m=>m[1]), ['0.10.21','0.10.20','0.10.19','0.10.18','0.10.17']);
  assert.match(changelog, /applause/);
  assert.doesNotMatch(changelog, /Version 0\.10\.16/);
  assert.match(html, /Archived release history/);
  assert.doesNotMatch(await renderDownloads(manifest, {versionPage:true}), /class="card changelog"/);
});

test('an unknown future version links to release notes in its manifest', async () => {
  const artifacts = [{file:'RELEASE_NOTES.md',bytes:4,sha256:'c'.repeat(64)}];
  const html = await renderDownloads({...manifest, version:'0.10.22',tag:'v0.10.22',artifacts}, {earlierVersions:['0.10.21']});
  assert.match(html, /href="\.\/v0\.10\.22\/RELEASE_NOTES\.md"/);
});

test('the page CLI uses verified current and retained notes, escapes raw HTML, and skips unsupported sources', async t => {
  const parent = await realpath(tmpdir());
  const directory = await mkdtemp(join(parent, 'tpv-download-notes-'));
  t.after(async () => {
    const checked = await realpath(directory);
    assert.equal(dirname(checked), parent);
    await rm(checked, { recursive: true, force: true });
  });
  const published = join(directory, 'public'), candidate = join(directory, 'incoming');
  await mkdir(published); await mkdir(candidate);
  const writeRelease = async (root, version, notes) => {
    await mkdir(root, { recursive: true });
    const file = join(root, 'release-manifest.json');
    await writeFile(file, JSON.stringify({ ...manifest, version, tag:`v${version}`, artifacts: [
      { file:'RELEASE_NOTES.md', bytes:Buffer.byteLength(notes), sha256:createHash('sha256').update(notes).digest('hex') },
    ] }));
    await writeFile(join(root, 'RELEASE_NOTES.md'), notes);
    return file;
  };
  const input = await writeRelease(candidate, '0.10.22', [
    '# KaraBooth 0.10.22', '## Playback <script>', '- Use **Room mode** and `karabooth-cli`.',
    '- <img src=x onerror=alert(1)> & safe copy', '  on a second line.',
    '', '```html', '- invisible fenced content', '```',
  ].join('\n'));
  await writeRelease(join(published,'v0.10.21'), '0.10.21', '## Library C#\n1. Retained entry from the published file');
  await writeRelease(join(published,'v0.10.20'), '0.10.20', '- Published checksum target');
  await writeFile(join(published,'v0.10.20','RELEASE_NOTES.md'), '- Tampered note should not render');
  await writeRelease(join(directory,'external'), '0.10.19', '- External directory should never be read');
  try { await symlink(join(directory,'external'), join(published,'v0.10.19'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch(error) {
    if (error.code !== 'EPERM') throw error;
    t.diagnostic('Directory symlinks are unavailable on this Windows host');
  }
  const output = join(directory, 'index.html'), script = fileURLToPath(new URL('../../scripts/render-downloads.mjs', import.meta.url));
  execFileSync(process.execPath, [script, input, output, '--public-dir', published, '--history', '0.10.21,0.10.20,0.10.19']);
  const html = await readFile(output, 'utf8');
  assert.match(html, /<h4>Playback &lt;script&gt;<\/h4>/);
  assert.match(html, /<li>Use <strong>Room mode<\/strong> and <code>karabooth-cli<\/code>\.<\/li>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; safe copy on a second line/);
  assert.match(html, /<h4>Library C#<\/h4>.*Retained entry from the published file/);
  assert.match(html, /href="\.\/v0\.10\.21\/RELEASE_NOTES\.md">Read the full release notes/);
  assert.match(html, /Find the running version in Help/);
  assert.doesNotMatch(html, /<script>|<img src=x|invisible fenced content|Tampered note|External directory/);
  const invalid = spawnSync(process.execPath, [script, input, output, '--public-dir', published, '--history', '../external']);
  assert.notEqual(invalid.status, 0, 'retained version arguments cannot escape the public root');
  execFileSync(process.execPath, [script, input, output, '--version-page']);
  const versionHtml = await readFile(output, 'utf8');
  assert.match(versionHtml, /class="card version-changelog"/);
  assert.match(versionHtml, /href="\.\/RELEASE_NOTES\.md">Read the full release notes/);
});

const annualSummaryImage = 'screenshot-booth-mobile-web-karaoke-wrapped-f76a93b416b4.png';
const annualSummaryNotes = '## Singer companion\n- Karaoke Wrapped summarizes recorded performance history by year.';
const galleryFile = new URL('../fixtures/release-gallery-1.1.0/screenshots.json', import.meta.url);
const annualSourceCommit = '80683f3f457b30a0787781a46ac6a48a68fd3e22';
const annualManifest = sourceCommit => ({
  version: '1.1.0', tag: 'v1.1.0', sourceCommit,
  artifacts: [{ file: 'RELEASE_NOTES.md', bytes: Buffer.byteLength(annualSummaryNotes),
    sha256: createHash('sha256').update(annualSummaryNotes).digest('hex') }],
});

test('1.1.0 display correction preserves original notes, gallery and release identity', async () => {
  const gallery = JSON.parse(await readFile(galleryFile, 'utf8'));
  assert.equal(gallery.version, '1.1.0');
  assert.equal(gallery.sourceCommit, annualSourceCommit);
  assert.equal(gallery.screenshots.length, 12);
  assert.equal(gallery.screenshots.filter(image => image.file === annualSummaryImage).length, 1);
  const released = annualManifest(gallery.sourceCommit);
  const notes = new Map([['1.1.0', annualSummaryNotes]]);
  const original = JSON.stringify({ released, gallery, notes: [...notes] });
  for (const image of gallery.screenshots) Object.freeze(image);
  Object.freeze(gallery.screenshots); Object.freeze(gallery);
  for (const versionPage of [false, true]) {
    const html = await renderDownloads(released, { versionPage, notes, gallery });
    assert.match(html, /Year in Review summarizes recorded performance history by year\./);
    assert.doesNotMatch(html, /Karaoke Wrapped/);
    assert.ok(!html.includes(annualSummaryImage));
    assert.equal((html.match(/<figure>/g) ?? []).length, 11);
    assert.doesNotThrow(() => assertDownloadPageScreenshots(html, gallery));
    const visibleImage = gallery.screenshots.find(image => image.file !== annualSummaryImage);
    const visibleUrl = '/booth/screenshots/1.1.0/' + visibleImage.file;
    assert.throws(() => assertDownloadPageScreenshots(html.replaceAll(visibleUrl, ''), gallery), /missing a published screenshot/);
    assert.throws(() => assertDownloadPageScreenshots(html + '/booth/screenshots/1.1.0/' + annualSummaryImage, gallery), /includes a retired screenshot/);
    for (const image of gallery.screenshots.filter(image => image.file !== annualSummaryImage)) {
      assert.ok(html.includes('/booth/screenshots/1.1.0/' + image.file), image.file);
    }
    assert.ok(html.includes(booth + '/commit/' + gallery.sourceCommit));
    assert.ok(html.includes(`href="${versionPage ? './' : './latest/'}RELEASE_NOTES.md" download`));
  }
  assert.equal(JSON.stringify({ released, gallery, notes: [...notes] }), original);
});

test('the annual-summary display correction leaves other releases and beta unchanged', async () => {
  const originalGallery = JSON.parse(await readFile(galleryFile, 'utf8'));
  for (const [version, beta] of [['1.0.0', false], ['1.1.1', false], ['1.1.0', true]]) {
    const gallery = { ...originalGallery, version };
    const released = { ...annualManifest(gallery.sourceCommit), version,
      tag: beta ? 'v1.0.0-beta.2' : 'v' + version, ...(beta && { channel: 'beta' }) };
    for (const versionPage of [false, true]) {
      const html = await renderDownloads(released, { versionPage, gallery, notes: new Map([[version, annualSummaryNotes]]) });
      assert.match(html, /Karaoke Wrapped summarizes recorded performance history by year\./);
      assert.doesNotMatch(html, /Year in Review/);
      assert.ok(html.includes(annualSummaryImage));
      assert.equal((html.match(/<figure>/g) ?? []).length, 12);
      assert.doesNotThrow(() => assertDownloadPageScreenshots(html, gallery, beta));
      const annualUrl = `/booth${beta ? '/beta' : ''}/screenshots/${version}/${annualSummaryImage}`;
      assert.throws(() => assertDownloadPageScreenshots(html.replaceAll(annualUrl, ''), gallery, beta), /missing a published screenshot/);
    }
  }
});

test('only the 1.1.0 history article receives the display label correction', async () => {
  const released = { ...annualManifest('a'.repeat(40)), version: '1.1.1', tag: 'v1.1.1' };
  const html = await renderDownloads(released, { earlierVersions: ['1.1.0'], notes: new Map([
    ['1.1.1', annualSummaryNotes], ['1.1.0', annualSummaryNotes],
  ]) });
  const articles = [...html.matchAll(/<article><h3>Version ([\d.]+)<\/h3>([\s\S]*?)<\/article>/g)];
  assert.match(articles.find(item => item[1] === '1.1.0')[2], /Year in Review/);
  assert.match(articles.find(item => item[1] === '1.1.1')[2], /Karaoke Wrapped/);
});

test('the CLI validates all 12 originals before omitting the old annual-summary display image', async t => {
  const parent = await realpath(tmpdir());
  const directory = await mkdtemp(join(parent, 'tpv-release-display-policy-'));
  t.after(async () => {
    const checked = await realpath(directory);
    assert.equal(dirname(checked), parent);
    await rm(checked, { recursive: true, force: true });
  });
  const galleryBytes = await readFile(galleryFile);
  const gallery = JSON.parse(galleryBytes);
  const galleryRoot = join(directory, 'screenshots'), galleryDirectory = join(galleryRoot, '1.1.0');
  await mkdir(galleryDirectory, { recursive: true });
  await writeFile(join(galleryDirectory, 'screenshots.json'), galleryBytes);
  for (const image of gallery.screenshots) {
    await copyFile(new URL(image.file, galleryFile), join(galleryDirectory, image.file));
  }
  const input = join(directory, 'release-manifest.json'), notesFile = join(directory, 'RELEASE_NOTES.md');
  await writeFile(input, JSON.stringify(annualManifest(gallery.sourceCommit)));
  await writeFile(notesFile, annualSummaryNotes);
  const output = join(directory, 'index.html'), script = fileURLToPath(new URL('../../scripts/render-downloads.mjs', import.meta.url));
  execFileSync(process.execPath, [script, input, output, '--screenshots-root', galleryRoot]);
  const html = await readFile(output, 'utf8');
  assert.match(html, /Year in Review/);
  assert.ok(!html.includes(annualSummaryImage));
  assert.equal((html.match(/<figure>/g) ?? []).length, 11);
  assert.deepEqual(await readFile(join(galleryDirectory, 'screenshots.json')), galleryBytes);
  assert.equal(await readFile(notesFile, 'utf8'), annualSummaryNotes);
  const hiddenPath = join(galleryDirectory, annualSummaryImage), original = await readFile(hiddenPath);
  const tampered = Buffer.from(original); tampered[0] ^= 1;
  await writeFile(hiddenPath, tampered);
  const invalid = spawnSync(process.execPath, [script, input, output, '--screenshots-root', galleryRoot], { encoding: 'utf8' });
  assert.notEqual(invalid.status, 0, 'An omitted image must still pass original checksum validation');
  assert.match(invalid.stderr, /Screenshot checksum differs/);
});
