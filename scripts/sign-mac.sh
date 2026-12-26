#!/bin/bash
# Release signing runs separately from compilation. No account password in the project.
set -euo pipefail
cd "$(dirname "$0")/.."
profile=${VK_NOTARY_PROFILE:-VibeKarma}
team=${APPLE_TEAM_ID:-}
if [[ -n "$team" && ! "$team" =~ ^[A-Z0-9]{10}$ ]]; then
  echo "Invalid APPLE_TEAM_ID" >&2; exit 1
fi
identities=$(security find-identity -v -p codesigning | awk -v team="$team" '
  /"Developer ID Application: / && (!team || index($0, "(" team ")")) {print $2}')
if [[ ! "$identities" =~ ^[A-Fa-f0-9]{40}$ ]]; then
  echo "需要唯一有效的 Developer ID Application 证书及私钥。多个团队时请指定 APPLE_TEAM_ID。" >&2
  exit 1
fi
identity=$identities
auth=(--keychain-profile "$profile")
if [[ -n "${VK_NOTARY_KEYCHAIN:-}" ]]; then auth+=(--keychain "$VK_NOTARY_KEYCHAIN"); fi
xcrun notarytool history "${auth[@]}" --output-format json >/dev/null
if [[ "${1:-}" == --check ]]; then
  echo "Developer ID Application and notary profile ready."
  exit 0
fi
arch=${1:?Expected aarch64 or x64}
triple=$(node -p 'require("./scripts/installers.cjs").macTargets[process.argv[1]]' "$arch")
name=$(node -p 'require("./scripts/installers.cjs").names[process.argv[1]]' "$arch")
[[ "$arch" == aarch64 || "$arch" == x64 ]]
bundle="${CARGO_TARGET_DIR:-src-tauri/target}/$triple/release/bundle"
app="$bundle/macos/VibeKarma.app"
test -d "$app"
plist="$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "com.vibekarma.desktop"
test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "$(node -p 'require("./package.json").version')"
exe="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$plist")"
expected=arm64
if [[ "$arch" == x64 ]]; then expected=x86_64; fi
test "$(lipo -archs "$exe")" = "$expected"
node -e 'const bytes = require("node:fs").readFileSync(process.argv[1]);
  const home = require("node:os").homedir() + "/";
  if (bytes.includes(home) || bytes.includes(home, 0, "utf16le")) throw Error("Build path leaked. Rebuild with pnpm bundle before submitting to Apple.");' "$exe"
mkdir -p "$bundle/dmg"
work=$(mktemp -d "$bundle/.notary.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
notarize() {
  local upload=$1 target=$2
  xcrun notarytool submit "$upload" "${auth[@]}" --wait --timeout 30m --output-format json > "$work/result.json" || {
    cat "$work/result.json" >&2; return 1
  }
  node -e 'const result = JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
    console.log("Apple notarization", result.id, result.status);
    if (result.status !== "Accepted") process.exit(1)' "$work/result.json"
  xcrun stapler staple "$target"
  xcrun stapler validate "$target"
}
# A retry can reuse a signed build only if it matches this exact certificate.
requirement="certificate leaf = H\"$identity\" and identifier \"com.vibekarma.desktop\""
signed_app() {
  codesign --verify --strict --deep -R="$requirement" "$app" || return 1
  local metadata
  metadata=$(codesign -dvvv "$app" 2>&1) || return 1
  grep -q '^Timestamp=' <<<"$metadata" && grep -q 'flags=.*runtime' <<<"$metadata"
}
if ! signed_app 2>/dev/null; then
  codesign --force --sign "$identity" --options runtime --timestamp "$app"
  signed_app
fi
ditto -c -k --keepParent "$app" "$work/app.zip"
notarize "$work/app.zip" "$app"
mkdir "$work/image"
ditto "$app" "$work/image/VibeKarma.app"
ln -s /Applications "$work/image/Applications"
hdiutil create -quiet -fs HFS+ -format UDZO -volname VibeKarma -srcfolder "$work/image" "$work/$name"
codesign --force --sign "$identity" --timestamp "$work/$name"
notarize "$work/$name" "$work/$name"
bash scripts/check-mac-dmg.sh "$work/$name" --inspect-only
mv -f "$work/$name" "$bundle/dmg/$name"
