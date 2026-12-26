import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { channels, repo, stableRelease } from "./update-channel.mjs";

const [dir, ...flags] = process.argv.slice(2);
assert(dir && !dir.startsWith("-") && flags.every(f => ["--publish", "--bridge"].includes(f)),
  "Usage: pnpm updates:publish <verified-directory> [--bridge] [--publish]");
assert.equal(process.platform, "darwin");
const stage = resolve(dir);
const { version } = JSON.parse(readFileSync("package.json"));
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).trim();
const api = path => JSON.parse(gh("api", "repos/" + repo + "/" + path));
const latest = api("releases/latest").tag_name;
const plan = channels(version, latest, flags.includes("--bridge"));
const releases = JSON.parse(gh("api", "--paginate", "--slurp", "repos/" + repo + "/releases?per_page=100")).flat();
const draft = stableRelease(releases, version);
assert(draft?.draft && !draft.prerelease, "Expected a verified stable draft before promotion");
const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.equal(api("commits/v" + version).sha, sha, "Check out the release tag");
const payloads = ["aarch64.app.tar.gz", "x64.app.tar.gz", "x64-setup.exe"]
  .map(suffix => `VibeKarma_${version}_${suffix}`);
const digest = name => "sha256:" + createHash("sha256").update(readFileSync(join(stage, name))).digest("hex");
assert.equal(draft.assets.find(a => a.name === payloads[2])?.digest, digest(payloads[2]));
const env = { ...process.env, VK_STAGE: stage };
delete env.VK_SMOKE_KEY;
execFileSync("cargo", ["test", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
  "--lib", "verify_staged_packages", "--", "--ignored"], { env, stdio: "inherit" });
for (const { tag, manifest } of plan) {
  const existing = releases.find(r => r.tag_name === tag);
  if (existing) assert(existing.prerelease && !existing.draft, "Unexpected channel state: " + tag);
  const missing = [];
  for (const name of payloads) {
    const asset = existing?.assets.find(a => a.name === name);
    if (asset) assert.equal(asset.digest, digest(name), "Refusing to overwrite " + name);
    else missing.push(join(stage, name));
  }
  console.log(`${tag}: ${missing.length} new packages, then ${manifest}`);
  if (!flags.includes("--publish")) continue;
  assert.equal(api("releases/latest").tag_name, latest, "Latest changed during staging");
  if (!existing) {
    gh("release", "create", tag, "--repo", repo, "--target", sha, "--prerelease", "--latest=false",
      "--title", tag === "updater" ? "VibeKarma · Auto-update" : "VibeKarma · v0.6.0 升级兼容",
      "--notes", "应用内更新专用。手动安装请前往[最新正式版](https://github.com/" + repo + "/releases/latest)。");
  }
  const upload = (...files) => gh("release", "upload", tag, "--repo", repo, ...files);
  if (missing.length) upload(...missing);
  const check = names => {
    const remote = api("releases/tags/" + tag);
    assert(remote.prerelease && !remote.draft);
    for (const name of names) assert.equal(remote.assets.find(a => a.name === name)?.digest, digest(name), name);
  };
  check(payloads);
  if (existing?.assets.find(a => a.name === manifest)?.digest !== digest(manifest)) {
    upload(join(stage, manifest), "--clobber");
  }
  check([manifest]);
}
if (!flags.includes("--publish")) console.log("Dry run only. No changes to GitHub.");
