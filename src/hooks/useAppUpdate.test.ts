import { describe, expect, it } from "vitest";
import { shouldCheck, visibleUpdate } from "./useAppUpdate";

describe("应用更新", () => {
  it("首次运行和跨过 24 小时才自动检查，系统时间回拨后可恢复", () => {
    expect(shouldCheck(0, 1)).toBe(true);
    expect(shouldCheck(1, 86_400_000)).toBe(false);
    expect(shouldCheck(1, 86_400_001)).toBe(true);
    expect(shouldCheck(2, 1)).toBe(true);
  });

  it("仅隐藏跳过的版本，手动检查后可恢复", () => {
    const update = { version: "0.7.0", notes: "" };
    expect(visibleUpdate({ time: 1, update, skipped: update.version })).toBeNull();
    expect(visibleUpdate({ time: 1, update, skipped: "0.6.1" })).toEqual(update);
    expect(visibleUpdate({ time: 1, update })).toEqual(update);
    expect(visibleUpdate({ time: 1, update: null })).toBeNull();
  });
});
