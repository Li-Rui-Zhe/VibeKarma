import { expect, test } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { channels, writeManifests } from "./update-channel.mjs";

test("the first stable update after 0.6.0 serves both clients with identical signatures", () => {
  const dir = mkdtempSync(join(tmpdir(), "vk-channel-"));
  try {
    const packages = {
      "darwin-aarch64": "aarch64.app.tar.gz",
      "darwin-x86_64": "x64.app.tar.gz",
      "windows-x86_64": "x64-setup.exe",
    };
    const entries = Object.entries(packages).map(([platform, suffix]) =>
      [platform, { name: "VibeKarma_0.7.0_" + suffix, signature: "signed-" + platform }]);
    writeManifests(dir, "0.7.0", "notes", Object.fromEntries(entries));
    const plan = channels("0.7.0", "v0.6.0");
    expect(plan).toEqual([
      { tag: "updater-v0.7.0", manifest: "latest.json" },
      { tag: "updater", manifest: "update.json" },
    ]);
    for (const { tag, manifest } of plan) {
      const data = JSON.parse(readFileSync(join(dir, manifest)));
      expect(data.version).toBe("0.7.0");
      for (const [target, file] of entries) {
        expect(data.platforms[target]).toEqual({
          url: "https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/" + tag + "/" + file.name,
          signature: file.signature,
        });
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("later updates reuse the channel unless explicitly bridging skipped versions", () => {
  expect(channels("0.10.0", "v0.9.0")).toEqual([{ tag: "updater", manifest: "update.json" }]);
  expect(channels("0.10.0", "v0.9.0", true)[0].tag).toBe("updater-v0.10.0");
  for (const version of ["0.5.0", "0.6.0", "1.0.0-rc"]) {
    expect(() => channels(version, "v0.6.0")).toThrow();
  }
});
