const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { version } = require("../package.json");

const names = {
  nsis: `VibeKarma_${version}_x64-setup.exe`,
  aarch64: `VibeKarma_${version}_aarch64.dmg`,
  x64: `VibeKarma_${version}_x64.dmg`,
};

const macTargets = { aarch64: "aarch64-apple-darwin", x64: "x86_64-apple-darwin" };

function testedInstallers() {
  assert.deepEqual(readdirSync("installers").sort(), Object.values(names).sort(), "Unexpected release files");
  return Object.values(names).map((name) => {
    const file = join("installers", name);
    const data = readFileSync(file);
    assert(data.length, `Empty installer: ${name}`);
    const digest = "sha256:" + createHash("sha256").update(data).digest("hex");
    return { name, data, digest };
  });
}

// Local verification only. Release workflows consume testedInstallers() directly.
if (require.main === module) {
  for (const { digest, name } of testedInstallers()) {
    process.stdout.write(`${digest.slice(7)}  ${name}\n`);
  }
}

module.exports = { names, macTargets, testedInstallers };
