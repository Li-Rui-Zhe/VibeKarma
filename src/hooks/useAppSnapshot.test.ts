import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "../lib/backend";
import { demoSnapshot } from "../lib/preview";
import type { DiaryUpdate } from "../types";
import { loadSnapshotWithRetry } from "./useAppSnapshot";

vi.mock("../lib/backend", () => ({ backend: { snapshot: vi.fn() } }));

const completed: DiaryUpdate = {
  progress: { activeDiaryCount: 0, failedDiaryCount: 0 },
  diary: demoSnapshot.diaries[0],
  error: null,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("applies the snapshot before a completion sent while the response is in flight", async () => {
  const received: number[] = [];
  vi.mocked(backend.snapshot).mockImplementationOnce(async onDiary => {
    onDiary(completed);
    return { ...demoSnapshot, activeDiaryCount: 1 };
  });
  await loadSnapshotWithRetry(
    snapshot => received.push(snapshot.activeDiaryCount),
    update => received.push(update.progress.activeDiaryCount),
  );
  expect(received).toEqual([1, 0]);
});

it("ignores late updates from a timed-out snapshot after reconnecting", async () => {
  const request = vi.mocked(backend.snapshot);
  request.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(demoSnapshot);
  const apply = vi.fn();
  const load = loadSnapshotWithRetry(vi.fn(), apply);
  await vi.advanceTimersByTimeAsync(5300);
  await load;
  request.mock.calls[0][0](completed);
  expect(apply).not.toHaveBeenCalled();
  request.mock.calls[1][0](completed);
  expect(apply).toHaveBeenCalledExactlyOnceWith(completed);
});
