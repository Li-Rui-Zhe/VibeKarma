import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const repo = "Li-Rui-Zhe/VibeKarma";

export const tag = "updater";
export const manifest = "update.json";

export function writeManifest(out, version, notes, packages) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const platforms = {};
  for (const [target, { name, signature }] of Object.entries(packages)) {
    assert(name.startsWith(`VibeKarma_${version}_`) && !name.includes("/") && signature);
    platforms[target] = {
      url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
      signature,
    };
  }
  writeFileSync(join(out, manifest), JSON.stringify({ version, notes, platforms }, null, 2));
}

export function assertNewer(version, latest) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.match(latest, /^v\d+\.\d+\.\d+$/);
  const previous = latest.slice(1).split(".").map(Number);
  const delta = version.split(".").map((part, i) => Number(part) - previous[i]);
  assert(delta.find(n => n !== 0) > 0, "Only stage a newer stable release");
}

export function stableRelease(releases, version) {
  const stableTag = "v" + version;
  return releases.find(r => !r.prerelease && (r.tag_name === stableTag ||
    (r.draft && r.tag_name.startsWith("untagged-") && r.name === "VibeKarma " + stableTag)));
}
