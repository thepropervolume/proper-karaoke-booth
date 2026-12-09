#!/bin/bash
set -euo pipefail

version=0.10.39
source_commit=18978069f23a9807ea5b56862eae94835966e53d
artifact_sha=f75ca63d3545567650db3dff977c068b32c3236dcf6d2a1936a1d6a28ada417f
file=Proper-Karaoke-Booth-${version}-ios-simulator.zip
base=https://release.thepropervolume.com/booth/v${version}
bundle_id=com.thepropervolume.karaoke
temp_dir="$(mktemp -d "${RUNNER_TEMP:?}/tpv-ios-capture.XXXXXXXX")"
device=''
created_device='no'

clear_simulator() {
  if [[ -n "$device" ]]; then
    xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
    if [[ "$created_device" == yes ]]; then xcrun simctl delete "$device" >/dev/null 2>&1 || true; fi
    device=''
  fi
}
trap clear_simulator EXIT

mkdir -p "${SCREENSHOT_OUTPUT:?}"
receipt="$SCREENSHOT_OUTPUT/receipt.txt"
archive="$temp_dir/$file"
curl --fail --silent --show-error --location --max-time 45 --proto '=https' \
  "$base/$file" --output "$archive"
printf '%s  %s\n' "$artifact_sha" "$archive" | shasum -a 256 --check
ditto -x -k "$archive" "$temp_dir"

app="$temp_dir/App.app"
plist="$app/Info.plist"
plist_value() { plutil -extract "$1" raw -o - "$plist"; }
test "$(plist_value CFBundleSupportedPlatforms.0)" = iPhoneSimulator
test "$(plist_value CFBundleIdentifier)" = "$bundle_id"
test "$(plist_value CFBundleShortVersionString)" = "$version"
architectures="$(xcrun lipo -archs "$app/App")"
case " $architectures " in
  *" $(uname -m) "*) ;;
  *) printf 'The simulator app lacks the runner architecture: %s.\n' "$architectures" >&2; exit 1 ;;
esac
{
  printf 'App: %s %s (%s), unsigned simulator release\n' "$bundle_id" "$version" "$(plist_value CFBundleVersion)"
  printf 'Source: %s\nArchive: %s/%s\nSHA-256: %s\n' "$source_commit" "$base" "$file" "$artifact_sha"
  printf '%s\n' 'Captures made using Apple Simulator. The signed App Store build was not used.'
} | tee "$receipt"

runtime="$(xcrun simctl list -j runtimes | jq -er '
  [.runtimes[] | select(.isAvailable == true and (.identifier | contains(".iOS-")))]
  | max_by(.version | split(".") | map(tonumber)) | .identifier')"
device_types="$(xcrun simctl list -j devicetypes)"

capture_launch() {
  local label="$1"
  shift
  local model type dimensions width height screenshot="$SCREENSHOT_OUTPUT/$label-welcome.png"
  for model in "$@"; do
    type="$(jq -r --arg name "$model" '.devicetypes[] | select(.name == $name) | .identifier' <<<"$device_types")"
    [[ -n "$type" ]] || continue
    device="$(xcrun simctl list -j devices available | jq -r --arg runtime "$runtime" --arg name "$model" '
      [ .devices[$runtime][]? | select(.name == $name and .isAvailable == true) ]
      | sort_by(.state != "Booted") | .[0].udid // empty')"
    if [[ -n "$device" ]]; then break; fi
    if device="$(xcrun simctl create "KaraBooth Capture $label" "$type" "$runtime")"; then
      created_device=yes
      break
    fi
  done
  if [[ -z "$device" ]]; then
    printf 'No compatible %s simulator for %s.\n' "$label" "$runtime" >&2
    return 1
  fi
  xcrun simctl bootstatus "$device" -b
  xcrun simctl ui "$device" appearance dark
  xcrun simctl status_bar "$device" override --time '9:41' \
    --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode active --cellularBars 4 \
    --batteryState discharging --batteryLevel 100
  xcrun simctl install "$device" "$app"
  xcrun simctl launch "$device" "$bundle_id"
  sleep 5
  xcrun simctl io "$device" screenshot "$screenshot"
  test -s "$screenshot"
  dimensions="$(sips -g pixelWidth -g pixelHeight "$screenshot")"
  width="$(awk '/pixelWidth:/ { print $2 }' <<<"$dimensions")"
  height="$(awk '/pixelHeight:/ { print $2 }' <<<"$dimensions")"
  case "$label ${width}x${height}" in
    'iPhoneMedium 1179x2556'|'iPhoneMedium 1206x2622'|'iPhone 1260x2736'|'iPhone 1290x2796'|'iPhone 1320x2868'|'iPad 2064x2752'|'iPad 2048x2732') ;;
    *) printf 'Unexpected App Store capture dimensions for %s: %sx%s.\n' "$label" "$width" "$height" >&2; return 1 ;;
  esac
  printf '%s: %s, %sx%s portrait, Night, %s\n' "$label" "$model" "$width" "$height" "$runtime" | tee -a "$receipt"
  printf '%s\n' "$(sips -g hasAlpha "$screenshot" | awk '/hasAlpha:/ { print $2 }') alpha channel reported" | tee -a "$receipt"
  clear_simulator
}

case "${SCREENSHOT_DEVICE:?}" in
  iPhone) capture_launch iPhone 'iPhone 17 Pro Max' 'iPhone 18 Pro Max' 'iPhone 16 Pro Max' 'iPhone 16 Plus' ;;
  iPhoneMedium) capture_launch iPhoneMedium 'iPhone 17 Pro' 'iPhone 16 Pro' 'iPhone 15 Pro' 'iPhone 14 Pro' ;;
  iPad) capture_launch iPad 'iPad Pro 13-inch (M5)' 'iPad Pro 13-inch (M4)' 'iPad Air 13-inch (M4)' 'iPad Air 13-inch (M3)' 'iPad Air 13-inch (M2)' ;;
  *) printf 'Choose iPhone, iPhoneMedium or iPad for the simulator capture.\n' >&2; exit 1 ;;
esac
