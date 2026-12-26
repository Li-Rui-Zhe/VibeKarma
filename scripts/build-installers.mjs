import installers from "./installers.cjs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const mac = process.platform === "darwin";
if (!mac && process.platform !== "win32") throw new Error("Installers require macOS or Windows");

// Rust embeds source paths in panic locations. Encoded flags preserve spaces in paths.
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f")
  ?? process.env.RUSTFLAGS?.split(/\s+/).filter(Boolean) ?? [];
const locations = [
  [homedir(), "/home/demo"],
  [process.env.CARGO_HOME, "/cargo"],
  [path.resolve(root), "/project"],
];
for (const [directory, alias] of locations) {
  if (directory) flags.push(`--remap-path-prefix=${directory}=${alias}`);
}

function signMac(arch) {
  const result = spawnSync("bash", ["scripts/sign-mac.sh", arch], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (mac) signMac("--check");
const targets = mac
  ? Object.values(installers.macTargets).map(target => ["--target", target, "--bundles", "app"])
  : [["--bundles", "nsis"]];
const cli = path.join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
for (const args of targets) {
  const build = spawnSync(process.execPath, [cli, "build", "--ci", ...args, "--", "--locked"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") },
  });
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);
}
if (mac) for (const arch of Object.keys(installers.macTargets)) signMac(arch);
await import("./check-bundles.mjs");
