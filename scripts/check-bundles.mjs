import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import installers from "./installers.cjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = process.env.CARGO_TARGET_DIR ? path.resolve(root, process.env.CARGO_TARGET_DIR) : path.join(root, "src-tauri", "target");
const expected = process.platform === "win32" ? [["nsis", ""]]
  : process.platform === "darwin" ? Object.entries(installers.macTargets) : [];
assert(expected.length, "Installer verification only supports Windows and macOS");
const html = readFileSync(path.join(root, "dist", "index.html"), "utf8");
const assets = [...html.matchAll(/(?:src|href)="\/?(assets\/[^"]+\.(?:js|css))"/g)].map(match => match[1]);
assert(assets.length, "Missing frontend entry assets");
for (const [key, triple] of expected) {
  const folder = triple ? "dmg" : "nsis";
  const release = path.join(target, triple, "release");
  const bundle = path.join(release, "bundle", folder);
  const files = readdirSync(bundle).filter(name => name.endsWith(triple ? ".dmg" : "-setup.exe"));
  const name = installers.names[key];
  assert.deepEqual(files, [name], `Unexpected installers in ${bundle}`);
  const file = statSync(path.join(bundle, name));
  assert(file.isFile() && file.size > 0, `Empty or invalid installer: ${name}`);
  const binary = readFileSync(path.join(release, triple ? "vibekarma" : "vibekarma.exe"));
  for (const asset of assets) {
    assert(binary.includes(asset), `${name} does not embed the current frontend asset ${asset}`);
  }
  console.log(`Verified installer: ${name}`);
}
