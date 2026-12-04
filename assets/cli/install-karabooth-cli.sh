#!/bin/sh
# Install an official version-specific CLI archive after checking its pinned SHA-256.
set -eu

fail() { printf '%s\n' "$*" >&2; exit 1; }
[ "$#" -eq 2 ] || fail 'Usage: sh install-karabooth-cli.sh VERSION ARCHIVE_SHA256'
version=$1
expected=$2
printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || fail 'Use an exact version such as 0.10.30.'
printf '%s\n' "$expected" | grep -Eq '^[a-f0-9]{64}$' || fail 'Provide the lowercase SHA-256 for this platform archive.'
case "$(uname -s)" in Linux) system=linux;; Darwin) system=macos;; *) fail 'Use the Windows archive, Scoop or WinGet on this platform.';; esac
case "$(uname -m)" in x86_64|amd64) arch=x64;; aarch64|arm64) arch=arm64;; *) fail 'This processor is not supported.';; esac
prefix=${KARABOOTH_CLI_PREFIX:-${HOME:?}/.local}
case "$prefix" in /*) ;; *) fail 'KARABOOTH_CLI_PREFIX must be absolute.';; esac
store=$prefix/lib/karabooth-cli
bin=$prefix/bin
launcher=$bin/karabooth-cli
owned='# KaraBooth CLI direct installer'
artifact=karabooth-cli-$version-$system-$arch.tar.gz
url=https://release.thepropervolume.com/booth/cli/v$version/$artifact

umask 022
mkdir -p "$store" "$bin"
if [ -e "$launcher" ] || [ -L "$launcher" ]; then
  [ -f "$launcher" ] && [ ! -L "$launcher" ] && [ "$(sed -n '2p' "$launcher")" = "$owned" ] ||
    fail 'An existing CLI launcher occupies this prefix. Choose a different KARABOOTH_CLI_PREFIX.'
fi
lock=$store/.install-lock
mkdir "$lock" 2>/dev/null || fail 'Another direct installation is active.'
stage=''
launcher_tmp=''
trap '[ -z "$stage" ] || rm -rf "$stage"; [ -z "$launcher_tmp" ] || rm -f "$launcher_tmp"; rmdir "$lock"' 0
trap 'exit 1' HUP INT TERM
stage=$(mktemp -d "$store/.stage-XXXXXXXX")
archive=$stage/$artifact
curl --disable --fail --silent --show-error --proto '=https' --tlsv1.2 --max-time 180 --output "$archive" "$url"
if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$archive"); else actual=$(shasum -a 256 "$archive"); fi
[ "${actual%% *}" = "$expected" ] || fail 'Archive checksum did not match. No CLI was installed.'
destination=$store/v$version-$system-$arch
if [ -e "$destination" ] || [ -L "$destination" ]; then
  [ -d "$destination" ] && [ ! -L "$destination" ] && [ -x "$destination/karabooth-cli" ] &&
    [ "$(cat "$destination/.archive-sha256" 2>/dev/null)" = "$expected" ] ||
    fail 'A different payload already occupies this version. Choose a different KARABOOTH_CLI_PREFIX.'
else
  mkdir "$stage/extracted"
  tar -xzf "$archive" -C "$stage/extracted"
  [ -f "$stage/extracted/karabooth-cli" ] && [ ! -L "$stage/extracted/karabooth-cli" ] &&
    [ -x "$stage/extracted/karabooth-cli" ] || fail 'The verified archive does not contain an executable CLI.'
  reported=$("$stage/extracted/karabooth-cli" --version)
  release_line=$(printf '%s\n' "$reported" | sed -n '1p')
  [ "$release_line" = "karabooth-cli $version" ] || fail 'The executable does not report this version.'
  printf '%s\n' "$expected" > "$stage/extracted/.archive-sha256"
  mv "$stage/extracted" "$destination"
fi
launcher_tmp=$(mktemp "$bin/.karabooth-cli-XXXXXXXX")
{
  printf '#!/bin/sh\n%s\n' "$owned"
  printf '%s\n' 'cli_bin=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)'
  printf 'exec "$cli_bin/../lib/karabooth-cli/v%s-%s-%s/karabooth-cli" "$@"\n' "$version" "$system" "$arch"
} > "$launcher_tmp"
chmod 0755 "$launcher_tmp"
mv -f "$launcher_tmp" "$launcher"
launcher_tmp=''
printf 'Installed %s\n' "$launcher"
printf 'Add %s to PATH if needed. Completions are in %s/completions.\n' "$bin" "$destination"
