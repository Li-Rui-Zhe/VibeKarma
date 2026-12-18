import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import installers from "./installers.cjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = process.env.CARGO_TARGET_DIR ? path.resolve(root, process.env.CARGO_TARGET_DIR) : path.join(root, "src-tauri", "target");
const mac = process.platform === "darwin";
const bundle = path.join(target, mac ? "universal-apple-darwin" : "", "release", "bundle");
const expected = process.platform === "win32" ? [["nsis", /-setup\.exe$/], ["msi", /\.msi$/]]
  : process.platform === "darwin" ? [["dmg", /\.dmg$/]] : [];
assert(expected.length, "Installer verification only supports Windows and macOS");
for (const [folder, extension] of expected) {
  const files = readdirSync(path.join(bundle, folder)).filter((name) => extension.test(name));
  assert.equal(files.length, 1, `Expected exactly one ${folder} installer`);
  const [name] = files;
  assert.equal(name, installers.names[folder], `Unexpected ${folder} installer name`);
  const file = statSync(path.join(bundle, folder, name));
  assert(file.isFile() && file.size > 0, `Empty or invalid installer: ${name}`);
  console.log(`Verified installer: ${name}`);
}
