import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import installers from "./installers.cjs";

assert.equal(process.platform, "darwin", "Prepare updates on a Mac");
const smoke = process.argv[2] === "--smoke";
assert(smoke || !process.argv[2], "Use --smoke or no arguments");
const read = file => readFileSync(file, "utf8").trim();
const { version } = JSON.parse(read("package.json"));
assert.match(version, /^\d+\.\d+\.\d+$/);
const repo = "Li-Rui-Zhe/VibeKarma";
const tag = "updater-v" + version;
const root = resolve(".cache/updates");
mkdirSync(root, { recursive: true });
const out = mkdtempSync(join(root, (smoke ? "test-" : "") + tag + "-"));
const scratch = mkdtempSync(join(tmpdir(), "vk-sign-"));
const key = smoke ? join(scratch, "test.key") : join(homedir(), ".tauri/vibekarma/updater.key");
const cli = (...args) => execFileSync(process.execPath, ["node_modules/@tauri-apps/cli/tauri.js", "signer", ...args],
  { env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "" }, stdio: ["ignore", "ignore", "inherit"] });
const platforms = {};
function sign(target, name) {
  const path = join(out, name);
  cli("sign", "-f", key, "--app-version", version, path);
  platforms[target] = {
    url: "https://github.com/" + repo + "/releases/download/" + tag + "/" + name,
    signature: read(path + ".sig"),
  };
  rmSync(path + ".sig");
}
function archive(dir, arch) {
  const name = installers.names[arch].replace(".dmg", ".app.tar.gz");
  execFileSync("/usr/bin/tar", ["--no-xattrs", "-czf", join(out, name), "-C", dir, "VibeKarma.app"],
    { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  sign(arch === "aarch64" ? "darwin-aarch64" : "darwin-x86_64", name);
}

try {
  if (smoke) {
    cli("generate", "--ci", "-w", key);
    archive("src-tauri/target/release/bundle/macos", process.arch === "arm64" ? "aarch64" : "x64");
  } else {
    const files = installers.testedInstallers();
    const headers = { "User-Agent": "VibeKarma" };
    if (process.env.GH_TOKEN) headers.Authorization = "Bearer " + process.env.GH_TOKEN;
    const response = await fetch("https://api.github.com/repos/" + repo + "/releases?per_page=30",
      { headers, signal: AbortSignal.timeout(20000) });
    assert(response.ok, "Cannot verify GitHub release: " + response.status);
    const release = (await response.json()).find(r => r.tag_name === "v" + version && !r.prerelease);
    assert(release, "Missing release. Drafts need GH_TOKEN with read access.");
    for (const file of files) {
      assert.equal(release.assets.find(a => a.name === file.name)?.digest, file.digest, file.name);
    }
    for (const arch of Object.keys(installers.macTargets)) {
      const image = join("installers", installers.names[arch]);
      execFileSync("bash", ["scripts/check-mac-dmg.sh", image, "--inspect-only"], { stdio: "inherit" });
      const mount = join(scratch, arch);
      mkdirSync(mount);
      execFileSync("hdiutil", ["attach", image, "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount]);
      try { archive(mount, arch); }
      finally { execFileSync("hdiutil", ["detach", mount]); }
    }
    writeFileSync(join(out, installers.names.nsis), files.find(f => f.name === installers.names.nsis).data);
    sign("windows-x86_64", installers.names.nsis);
  }
  const notes = read("docs/releases/v" + version + ".md").split("## 下载")[0].split("\n").slice(1).join("\n").trim();
  assert(notes.length > 0 && notes.length <= 4000);
  writeFileSync(join(out, "latest.json"), JSON.stringify({ version, notes, platforms }, null, 2));
  const env = { ...process.env, VK_STAGE: out };
  delete env.VK_SMOKE_KEY;
  if (smoke) env.VK_SMOKE_KEY = key + ".pub";
  execFileSync("cargo", ["test", "--locked", "--manifest-path", "src-tauri/Cargo.toml", "--lib",
    "verify_staged_packages", "--", "--ignored"], { env, stdio: "inherit" });
  console.log(smoke ? "Local upgrade verified with a temporary key." : "Verified update directory: " + out);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
