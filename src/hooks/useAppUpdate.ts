import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { version } from "../../package.json";
import { isTauriRuntime } from "../lib/backend";
import type { AppUpdateInfo } from "../types";

const cacheKey = "vibekarma.updates." + version;
const autoKey = "vibekarma.updates.auto";
type Check = { time: number; update: AppUpdateInfo | null; skipped?: string; error?: string };

function load(): Check {
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey) || "null");
    if (Number.isFinite(value?.time) && (value.update === null ||
      (typeof value.update?.version === "string" && typeof value.update.notes === "string"))) return value;
  } catch { /* Invalid cache can be rebuilt by checking again. */ }
  return { time: 0, update: null };
}

export function shouldCheck(time: number, now: number) {
  return !time || now < time || now - time >= 86_400_000;
}

export function visibleUpdate(result: Check) {
  return result.update?.version === result.skipped ? null : result.update;
}

export function useAppUpdate() {
  const native = isTauriRuntime();
  const [auto, setAuto] = useState(() => localStorage.getItem(autoKey) !== "off");
  const [result, setResult] = useState(load);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState("");
  const busy = useRef(false);
  const update = visibleUpdate(result);

  function save(next: Check) {
    setResult(next);
    localStorage.setItem(cacheKey, JSON.stringify(next));
  }

  const check = useCallback(async (manual: boolean) => {
    if (!native || busy.current) return;
    const previous = load();
    if (!manual && !shouldCheck(previous.time, Date.now())) return;
    busy.current = true;
    setChecking(true);
    setFailure("");
    try {
      const latest = await invoke<AppUpdateInfo | null>("check_app_update");
      save({ time: Date.now(), update: latest, skipped: manual ? undefined : previous.skipped });
    } catch (error) {
      save({ ...previous, time: Date.now(), error: String(error) });
    } finally {
      setChecking(false);
      busy.current = false;
    }
  }, [native]);

  useEffect(() => {
    if (!auto || !native) return;
    void check(false);
    const timer = setInterval(() => void check(false), 900_000);
    return () => clearInterval(timer);
  }, [auto, native, check]);

  async function install() {
    if (!native || !update || busy.current) return;
    busy.current = true;
    setFailure("");
    setProgress(0);
    const channel = new Channel<number>();
    channel.onmessage = setProgress;
    try {
      await invoke("install_app_update", { version: update.version, progress: channel });
    } catch (error) {
      setFailure(String(error));
      setProgress(null);
      busy.current = false;
    }
  }

  return {
    version, native, auto, checking, update, progress, installing: progress !== null,
    error: failure || result.error, checked: !!result.time, skipped: !!result.update && !update,
    toggle(enabled: boolean) {
      localStorage.setItem(autoKey, enabled ? "on" : "off");
      setAuto(enabled);
    },
    check: () => check(true), install,
    skip() {
      setFailure("");
      save({ ...result, skipped: update?.version });
    },
  };
}
