#!/bin/bash
set -euo pipefail
image=${1:?Pass an aarch64 or x64 release DMG}
version=$(node -p "require('./package.json').version")
case "$(basename "$image")" in
  "VibeKarma_${version}_aarch64.dmg") arch=arm64 ;;
  "VibeKarma_${version}_x64.dmg") arch=x86_64 ;;
  *) echo "Unexpected installer name: $image" >&2; exit 1 ;;
esac
verify_identity() {
  local metadata
  codesign --verify --strict --all-architectures "$1" || return 1
  metadata=$(codesign -dv --verbose=4 "$1" 2>&1)
  grep -q '^Authority=Developer ID Application:' <<<"$metadata" || return 1
  grep -q '^Timestamp=' <<<"$metadata" || return 1
  if [[ "$1" == *.app ]]; then grep -q 'flags=.*runtime' <<<"$metadata" || return 1; fi
  xcrun stapler validate "$1" >&2 || return 1
  sed -n 's/^TeamIdentifier=//p' <<<"$metadata"
}
hdiutil verify "$image" >/dev/null
team=$(verify_identity "$image")
[[ "$team" =~ ^[A-Z0-9]{10}$ ]]
[[ -z "${APPLE_TEAM_ID:-}" || "$team" == "$APPLE_TEAM_ID" ]]
spctl --assess --type open --context context:primary-signature "$image"
mountpoint=$(mktemp -d)
hdiutil attach "$image" -mountpoint "$mountpoint" -readonly -nobrowse -noautoopen >/dev/null || { rmdir "$mountpoint"; exit 1; }
trap 'hdiutil detach "$mountpoint" >/dev/null && rmdir "$mountpoint"' EXIT
app="$mountpoint/VibeKarma.app"
plist="$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "com.vibekarma.desktop"
test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "$version"
for license in LICENSE NOTICE CEFFontsCJK-OFL-1.1.txt NaniFont-OFL-1.1.txt; do
  test -s "$app/Contents/Resources/licenses/$license"
done
executable="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$plist")"
actual=$(lipo -archs "$executable")
if [[ "$actual" != "$arch" ]]; then
  echo "Expected only $arch in $image, got $actual" >&2
  exit 1
fi
app_team=$(verify_identity "$app")
test "$app_team" = "$team"
spctl --assess --type execute "$app"
if [[ "${2:-}" == "--inspect-only" ]]; then
  echo "Verified $arch package contents and signature. Startup skipped."
  exit 0
fi
node scripts/smoke-native.mjs "$executable"
