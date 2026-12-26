import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const repo = "Li-Rui-Zhe/VibeKarma";

export function writeManifests(out, version, notes, packages, smoke = false) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  function write(file, tag) {
    const platforms = {};
    for (const [target, { name, signature }] of Object.entries(packages)) {
      assert(name.startsWith(`VibeKarma_${version}_`) && !name.includes("/") && signature);
      platforms[target] = {
        url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
        signature,
      };
    }
    writeFileSync(join(out, file), JSON.stringify({ version, notes, platforms }, null, 2));
  }
  write("update.json", "updater");
  if (!smoke) write("latest.json", "updater-v" + version);
}

// v0.6.0 builds its download URL from GitHub's latest stable tag.
export function channels(version, latest, bridge = false) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.match(latest, /^v\d+\.\d+\.\d+$/);
  const previous = latest.slice(1).split(".").map(Number);
  const delta = version.split(".").map((part, i) => Number(part) - previous[i]);
  assert(delta.find(n => n !== 0) > 0, "Only stage a newer stable release");
  const plan = [{ tag: "updater", manifest: "update.json" }];
  if (bridge || latest === "v0.6.0") {
    plan.unshift({ tag: "updater-v" + version, manifest: "latest.json" });
  }
  return plan;
}

export function stableRelease(releases, version) {
  const tag = "v" + version;
  return releases.find(r => !r.prerelease && (r.tag_name === tag ||
    (r.draft && r.tag_name.startsWith("untagged-") && r.name === "VibeKarma " + tag)));
}
