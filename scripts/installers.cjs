const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { version } = require("../package.json");

const names = {
  nsis: `VibeKarma_${version}_x64-setup.exe`,
  msi: `VibeKarma_${version}_x64_en-US.msi`,
  dmg: `VibeKarma_${version}_universal.dmg`,
};

// Windows artifacts retain the nsis/ and msi/ subdirectories. The DMG is a single file.
function testedInstallers() {
  return Object.entries(names).map(([folder, name]) => {
    const file = join("installers", folder === "dmg" ? "" : folder, name);
    const data = readFileSync(file);
    assert(data.length, `Empty installer: ${name}`);
    const digest = "sha256:" + createHash("sha256").update(data).digest("hex");
    return { name, data, digest };
  });
}

module.exports = { names, testedInstallers };
