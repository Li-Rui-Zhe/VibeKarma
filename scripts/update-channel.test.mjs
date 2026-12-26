import { expect, test } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertNewer, writeManifest } from "./update-channel.mjs";

test("only the fixed manifest is generated for all supported platforms", () => {
  const dir = mkdtempSync(join(tmpdir(), "vk-channel-"));
  try {
    const packages = {
      "darwin-aarch64": "aarch64.app.tar.gz",
      "darwin-x86_64": "x64.app.tar.gz",
      "windows-x86_64": "x64-setup.exe",
    };
    const entries = Object.entries(packages).map(([platform, suffix]) =>
      [platform, { name: "VibeKarma_0.7.0_" + suffix, signature: "signed-" + platform }]);
    writeManifest(dir, "0.7.0", "notes", Object.fromEntries(entries));
    expect(readdirSync(dir)).toEqual(["update.json"]);
    const data = JSON.parse(readFileSync(join(dir, "update.json")));
    expect(data.version).toBe("0.7.0");
    for (const [target, file] of entries) {
      expect(data.platforms[target]).toEqual({
        url: "https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/updater/" + file.name,
        signature: file.signature,
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only newer stable versions can be published", () => {
  expect(() => assertNewer("0.10.0", "v0.9.0")).not.toThrow();
  for (const version of ["0.5.0", "0.6.0", "1.0.0-rc"]) {
    expect(() => assertNewer(version, "v0.6.0")).toThrow();
  }
});
