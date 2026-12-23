#!/bin/bash
set -euo pipefail
umask 077

# Hosted runners import disposable credentials. The opt-in, repository-scoped
# dedicated Mac can use its existing private Developer ID keychain locally.
dedicated=false
if [[ "${1:-}" == --dedicated-keychain && "$#" == 1 ]]; then
  dedicated=true
elif [[ "$#" != 0 ]]; then
  printf 'Usage: %s [--dedicated-keychain]\n' "$0" >&2
  exit 1
fi

if "$dedicated"; then
  [[ "${RUNNER_ENVIRONMENT:-}" == self-hosted ]] || { echo 'Use the dedicated self-hosted release runner.' >&2; exit 1; }
  # The one-shot runner has a private HOME. Resolve the account's real home
  # using the local directory service to find the authorized keychain.
  account_home=$(/usr/bin/dscl . -read "/Users/$(id -un)" NFSHomeDirectory | /usr/bin/sed -n 's/^NFSHomeDirectory: //p')
  [[ "$account_home" == /Users/* && "$account_home" != *$'\n'* && -d "$account_home" ]] || exit 1
  signing_dir="$account_home/.config/karabooth-mac-release"
  keychain="$signing_dir/DeveloperID.keychain-db"
  password_file="$signing_dir/keychain-password"
  owner=$(id -un)
  for path in "$signing_dir" "$keychain" "$password_file"; do
    [[ ! -L "$path" && "$(stat -f %Su "$path")" == "$owner" ]] || exit 1
  done
  [[ -d "$signing_dir" && "$(stat -f %OLp "$signing_dir")" == 700 && -f "$keychain" && -f "$password_file" &&
    "$(stat -f %OLp "$keychain")" == 600 && "$(stat -f %OLp "$password_file")" == 600 ]] || exit 1
else
  [[ "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || { echo 'Import signing credentials only on a disposable hosted runner.' >&2; exit 1; }
  for name in TPV_MAC_CERTIFICATES TPV_MAC_CERTIFICATES_PASSWORD TPV_MAC_NOTARY_KEY TPV_MAC_NOTARY_KEY_ID TPV_MAC_NOTARY_ISSUER; do
    if [[ -z "${!name:-}" ]]; then
      printf 'Missing %s. Configure the Apple Developer ID release secrets.\n' "$name" >&2
      exit 1
    fi
  done
fi

previous_keychains=()
changed_list=false
relock=false
work=
lock=
cleanup() {
  local result=$?
  trap - EXIT
  if "$changed_list"; then
    /usr/bin/security list-keychains -d user -s "${previous_keychains[@]}" || { echo 'Could not restore the Mac keychain search list.' >&2; result=1; }
  fi
  if "$relock"; then
    /usr/bin/security lock-keychain "$keychain" || { echo 'Could not restore the dedicated keychain lock.' >&2; result=1; }
  fi
  if [[ -n "$work" ]]; then
    /usr/bin/security delete-keychain "$keychain" 2>/dev/null || true
    rm -f "$work/identities.p12" "$work/AuthKey.p8"
    rmdir "$work" 2>/dev/null || true
  fi
  if [[ -n "$lock" ]]; then rmdir "$lock" || result=1; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if "$dedicated"; then
  # Share the lock used by the authorized KaraStudio local signing helper.
  lock_path="$signing_dir/.karastudio-signing.lock"
  mkdir "$lock_path" || { echo 'The shared Mac signing lock is already held.' >&2; exit 1; }
  lock="$lock_path"
  # Apple tools and electron-builder must see the same real keychain search
  # domain. Keep downloaded build tools in the runner's isolated cache.
  export ELECTRON_CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/electron"
  export ELECTRON_BUILDER_CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/electron-builder"
  export HOME="$account_home"
fi
while IFS= read -r entry; do
  path=$(printf '%s\n' "$entry" | /usr/bin/sed -n 's/^[[:space:]]*"\([^"]*\)"[[:space:]]*$/\1/p')
  if [[ -n "$path" ]]; then previous_keychains+=("$path"); fi
done < <(/usr/bin/security list-keychains -d user)
[[ "${#previous_keychains[@]}" -gt 0 ]] || exit 1

if "$dedicated"; then
  # Preserve an unlocked keychain, and re-lock one which was locked on entry.
  if ! /usr/bin/security show-keychain-info "$keychain" >/dev/null 2>&1; then relock=true; fi
  /usr/bin/security unlock-keychain -p "$(<"$password_file")" "$keychain"
  export APPLE_KEYCHAIN="$keychain" APPLE_KEYCHAIN_PROFILE=KaraBooth-Notary
  unset APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER
else
  work=$(mktemp -d)
  keychain="$work/karabooth.keychain-db"
  printf '%s' "$TPV_MAC_CERTIFICATES" | base64 -D > "$work/identities.p12"
  printf '%s' "$TPV_MAC_NOTARY_KEY" | base64 -D > "$work/AuthKey.p8"
  keychain_password=$(openssl rand -hex 32)
  /usr/bin/security create-keychain -p "$keychain_password" "$keychain"
  /usr/bin/security set-keychain-settings -lut 3600 "$keychain"
  /usr/bin/security unlock-keychain -p "$keychain_password" "$keychain"
  /usr/bin/security import "$work/identities.p12" -k "$keychain" -P "$TPV_MAC_CERTIFICATES_PASSWORD" \
    -T /usr/bin/codesign -T /usr/bin/pkgbuild
  /usr/bin/security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain" >/dev/null
  export APPLE_API_KEY="$work/AuthKey.p8" APPLE_API_KEY_ID="$TPV_MAC_NOTARY_KEY_ID" APPLE_API_ISSUER="$TPV_MAC_NOTARY_ISSUER"
  unset APPLE_KEYCHAIN_PROFILE APPLE_KEYCHAIN
fi
remaining_keychains=()
for chain in "${previous_keychains[@]}"; do
  if [[ "$chain" != "$keychain" ]]; then remaining_keychains+=("$chain"); fi
done
if [[ "${previous_keychains[0]}" != "$keychain" ]]; then
  changed_list=true
  if [[ "${#remaining_keychains[@]}" -gt 0 ]]; then
    /usr/bin/security list-keychains -d user -s "$keychain" "${remaining_keychains[@]}"
  else
    /usr/bin/security list-keychains -d user -s "$keychain"
  fi
fi

application=$(/usr/bin/security find-identity -v -p codesigning "$keychain" | awk '/"Developer ID Application:/ {print $2}')
installer=$(/usr/bin/security find-identity -v -p basic "$keychain" | awk -F'"' '/"Developer ID Installer:/ {print $2}')
if [[ ! "$application" =~ ^[[:xdigit:]]{40}$ || "$installer" != "Developer ID Installer:"* || "$installer" == *$'\n'* ]]; then
  printf 'The keychain must contain one valid Developer ID Application and one valid Developer ID Installer identity.\n' >&2
  exit 1
fi
export TPV_MAC_APPLICATION_IDENTITY="$application" TPV_MAC_INSTALLER_IDENTITY="$installer" TPV_MAC_KEYCHAIN="$keychain"
unset TPV_MAC_CERTIFICATES TPV_MAC_CERTIFICATES_PASSWORD TPV_MAC_NOTARY_KEY TPV_MAC_NOTARY_KEY_ID TPV_MAC_NOTARY_ISSUER

# Private credential files and their directory already have mode 0600/0700.
# The published package output and installed payload must be user-readable.
umask 022
node scripts/package-app.mjs mac --developer-id
if [[ "$(node scripts/mac-compatibility.mjs)" == 1 && "$(node -p 'Number(!Object.hasOwn(require("./package.json"), "releaseBeta"))')" == 1 ]]; then
  node scripts/package-app.mjs mac --developer-id --monterey
fi
