import { expect, test } from "vitest";
import { updateNotes } from "./update-notes.mjs";

test("formats the release summary as readable text and excludes downloads", () => {
  const md = [
    "# VibeKarma v1.0.0", "", "## **本次更新**", "",
    "- 参考[安装指南](https://example.com/help(mac))",
    "- 修复 `a_b` 的 *显示* 问题", "", "## 下载", "安装包",
  ].join("\r\n");
  expect(updateNotes(md)).toBe("本次更新\n\n• 参考安装指南\n• 修复 a_b 的 显示 问题");
});

test("keeps the first paragraph and ordered steps without markup", () => {
  expect(updateNotes("**注意**\n\n1. [退出][app]\n2. 重启\n\n[app]: https://example.com"))
    .toBe("注意\n\n1. 退出\n2. 重启");
});

test("rejects empty or oversized notes after conversion", () => {
  expect(() => updateNotes("# Title\n\n## 下载\nfiles")).toThrow();
  expect(() => updateNotes("x".repeat(4001))).toThrow();
});
