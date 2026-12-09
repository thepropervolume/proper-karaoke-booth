#!/bin/bash
set -euo pipefail
umask 077

for name in TPV_MAC_CERTIFICATES TPV_MAC_CERTIFICATES_PASSWORD TPV_MAC_NOTARY_KEY TPV_MAC_NOTARY_KEY_ID TPV_MAC_NOTARY_ISSUER; do
  if [[ -z "${!name:-}" ]]; then
    printf 'Missing %s. Configure the Apple Developer ID release secrets.\n' "$name" >&2
    exit 1
  fi
done

# The hosted runner is disposable. Restore its search list on exit.
previous_keychains=()
while IFS= read -r entry; do
  entry="${entry#*\"}"
  previous_keychains+=("${entry%\"}")
done < <(security list-keychains -d user)
work=$(mktemp -d)
keychain="$work/karabooth.keychain-db"
cleanup() {
  security list-keychains -d user -s "${previous_keychains[@]}" || true
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -f "$work/identities.p12" "$work/AuthKey.p8"
  rmdir "$work" 2>/dev/null || true
}
trap cleanup EXIT

printf '%s' "$TPV_MAC_CERTIFICATES" | base64 -D > "$work/identities.p12"
printf '%s' "$TPV_MAC_NOTARY_KEY" | base64 -D > "$work/AuthKey.p8"
keychain_password=$(openssl rand -hex 32)
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security list-keychains -d user -s "$keychain" "${previous_keychains[@]}"
security import "$work/identities.p12" -k "$keychain" -P "$TPV_MAC_CERTIFICATES_PASSWORD" \
  -T /usr/bin/codesign -T /usr/bin/pkgbuild
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain" >/dev/null

application=$(security find-identity -v -p codesigning "$keychain" | awk '/"Developer ID Application:/ {print $2}')
installer=$(security find-identity -v -p basic "$keychain" | awk -F'"' '/"Developer ID Installer:/ {print $2}')
if [[ ! "$application" =~ ^[[:xdigit:]]{40}$ || "$installer" != "Developer ID Installer:"* || "$installer" == *$'\n'* ]]; then
  printf 'The export must contain one valid Developer ID Application and one valid Developer ID Installer identity.\n' >&2
  exit 1
fi
export TPV_MAC_APPLICATION_IDENTITY="$application" TPV_MAC_INSTALLER_IDENTITY="$installer" TPV_MAC_KEYCHAIN="$keychain"
export APPLE_API_KEY="$work/AuthKey.p8" APPLE_API_KEY_ID="$TPV_MAC_NOTARY_KEY_ID" APPLE_API_ISSUER="$TPV_MAC_NOTARY_ISSUER"
unset TPV_MAC_CERTIFICATES TPV_MAC_CERTIFICATES_PASSWORD TPV_MAC_NOTARY_KEY TPV_MAC_NOTARY_KEY_ID TPV_MAC_NOTARY_ISSUER

node scripts/package-app.mjs mac --developer-id
if [[ "$(node scripts/mac-compatibility.mjs)" == 1 ]]; then
  node scripts/package-app.mjs mac --developer-id --monterey
fi
