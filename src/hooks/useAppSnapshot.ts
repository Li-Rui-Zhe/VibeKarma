import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "../lib/backend";
import type { AppSettings, AppSnapshot, DiaryEntry, DiaryUpdate } from "../types";

const SNAPSHOT_TIMEOUT_MS = 5_000;
const SNAPSHOT_ATTEMPTS = 3;

export function useAppSnapshot(onDiaryUpdate: (update: DiaryUpdate) => void) {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const loading = useRef(false);

  const loadSnapshot = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setBootError(null);
    try {
      await loadSnapshotWithRetry(setSnapshot, update => {
        setSnapshot(current => current && {
          ...current,
          ...update.progress,
          diaries: update.diary ? insertDiary(current.diaries, update.diary) : current.diaries,
        });
        onDiaryUpdate(update);
      });
    } catch (error) {
      setBootError(`初始化失败：${String(error)}`);
    } finally {
      loading.current = false;
    }
  }, [onDiaryUpdate]);

  useEffect(() => { void loadSnapshot(); }, [loadSnapshot]);

  const setSettings = useCallback((settings: AppSettings) => {
    setSnapshot(current => current && { ...current, settings });
  }, []);

  const addDiary = useCallback((diary: DiaryEntry) => {
    setSnapshot(current => current && { ...current, diaries: insertDiary(current.diaries, diary) });
  }, []);

  return { snapshot, bootError, loadSnapshot, setSettings, addDiary };
}

function insertDiary(current: DiaryEntry[], diary: DiaryEntry) {
  const diaries = current.filter(item => item.id !== diary.id);
  const timestamp = Date.parse(diary.createdAt);
  const index = diaries.findIndex(item => Date.parse(item.createdAt) <= timestamp);
  diaries.splice(index < 0 ? diaries.length : index, 0, diary);
  return diaries;
}

export async function loadSnapshotWithRetry(
  onSnapshot: (snapshot: AppSnapshot) => void,
  onUpdate: (update: DiaryUpdate) => void,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt += 1) {
    // A job may finish after Rust took the snapshot but before the IPC response arrives.
    const buffered: DiaryUpdate[] = [];
    let phase: "loading" | "ready" | "expired" = "loading";
    const request = backend.snapshot(update => {
      if (phase === "loading") buffered.push(update);
      if (phase === "ready") onUpdate(update);
    });
    try {
      onSnapshot(await withTimeout(request, SNAPSHOT_TIMEOUT_MS));
    } catch (error) {
      phase = "expired";
      lastError = error;
      if (attempt < SNAPSHOT_ATTEMPTS - 1) {
        await new Promise(resolve => window.setTimeout(resolve, 300));
      }
      continue;
    }
    phase = "ready";
    buffered.forEach(onUpdate);
    buffered.length = 0;
    return;
  }
  throw lastError;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("读取应用状态超时")), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}
