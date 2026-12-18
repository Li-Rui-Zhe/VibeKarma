#!/bin/bash
set -euo pipefail
image=${1:?Pass a Universal 2 release DMG}
hdiutil verify "$image" >/dev/null
mountpoint=$(mktemp -d)
hdiutil attach "$image" -mountpoint "$mountpoint" -readonly -nobrowse -noautoopen >/dev/null || { rmdir "$mountpoint"; exit 1; }
trap 'hdiutil detach "$mountpoint" >/dev/null && rmdir "$mountpoint"' EXIT
app="$mountpoint/VibeKarma.app"
plist="$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "com.vibekarma.desktop"
test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "$(node -p "require('./package.json').version")"
for license in LICENSE NOTICE CEFFontsCJK-OFL-1.1.txt NaniFont-OFL-1.1.txt; do
  test -s "$app/Contents/Resources/licenses/$license"
done
executable="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$plist")"
lipo "$executable" -verify_arch x86_64 arm64
codesign --verify --strict --all-architectures --verbose=2 "$app"
node scripts/smoke-native.mjs "$executable"
