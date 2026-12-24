import { useCallback, useEffect, useRef, useState } from "react";
import { backend, subscribe } from "../lib/backend";
import { cliUpdateFailure } from "../lib/codexIssue";
import type { AppSettings, CodexCliInfo, CodexCliUpdateInfo } from "../types";

export function useCodexCli(notify: (message: string) => void) {
  const [cliError, setCliError] = useState<string | null>(null);
  const [cliUpdating, setCliUpdating] = useState(false);
  const updateInFlight = useRef(false);
  const [cliInfo, setCliInfo] = useState<CodexCliInfo | null>(null);
  const [cliChecking, setCliChecking] = useState(true);
  const [cliUpdateInfo, setCliUpdateInfo] = useState<CodexCliUpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const sequence = useRef(0);
  const pending = useRef<Promise<CodexCliInfo> | null>(null);

  const beginCheck = useCallback(() => {
    const id = ++sequence.current;
    setCliUpdateInfo(null);
    setCliChecking(true);
    setUpdateChecking(true);
    return {
      current: () => sequence.current === id,
      onUpdate: (info: CodexCliUpdateInfo) => {
        if (sequence.current !== id) return;
        setCliUpdateInfo(info);
        setUpdateChecking(false);
      },
    };
  }, []);

  const refreshCli = useCallback((force = false) => {
    if (pending.current && !force) return pending.current;
    const check = beginCheck();
    const request = backend.inspectCodexCli(check.onUpdate, force)
      .catch((error): CodexCliInfo => {
        if (check.current()) {
          setUpdateChecking(false);
        }
        return {
          available: false, source: null, path: null, version: null,
          updateHelp: null, message: String(error),
        };
      })
      .then(info => {
        if (check.current()) {
          setCliInfo(info);
          setCliChecking(false);
          pending.current = null;
        }
        return info;
      });
    pending.current = request;
    return request;
  }, [beginCheck]);

  const saveCliPath = async (settings: AppSettings) => {
    pending.current = null;
    const check = beginCheck();
    try {
      const saved = await backend.saveSettings(settings, check.onUpdate);
      if (check.current()) setCliInfo(saved.cli);
      return saved.settings;
    } catch (error) {
      if (check.current()) void refreshCli();
      throw error;
    } finally {
      if (check.current()) setCliChecking(false);
    }
  };

  const recheckCli = async () => {
    if (cliChecking || cliUpdating) return;
    const info = await refreshCli();
    if (info.available) {
      setCliError(null);
      notify(`CLI 已重新检测${info.version ? ` · ${info.version}` : ""}，尚未验证模型调用`);
    } else {
      setCliError(info.message);
    }
  };

  const performCliUpdate = async () => {
    if (updateInFlight.current || updateChecking || cliChecking) return;
    if (!cliUpdateInfo?.canUpdate || !cliUpdateInfo.path || !cliUpdateInfo.currentVersion) return;
    updateInFlight.current = true;
    setCliUpdating(true);
    setCliError(null);
    try {
      const result = await backend.updateCodexCli(cliUpdateInfo.path, cliUpdateInfo.currentVersion);
      notify(`CLI 已更新至 ${result.cli.version ?? "新版本"}${result.retriedCount > 0 ? `，正在重试 ${result.retriedCount} 篇日记` : ""}`);
    } catch (error) {
      setCliError(cliUpdateFailure(String(error), cliInfo, cliUpdateInfo));
    } finally {
      void refreshCli();
      updateInFlight.current = false;
      setCliUpdating(false);
    }
  };

  useEffect(() => { void refreshCli(); }, [refreshCli]);
  useEffect(() => subscribe("codex-log", log => {
    if (log.level !== "error") return;
    const cliFailure = /Codex CLI|无法启动 Codex|没有找到可用的 Codex/.test(log.message);
    if (cliFailure) setCliError(log.message);
    notify(cliFailure ? "Codex CLI 需要处理，请查看错误提示" : log.message);
  }), [notify]);

  return {
    cliInfo, cliChecking, cliUpdateInfo, updateChecking, cliUpdating, cliError,
    setCliError, refreshCli, recheckCli, saveCliPath, performCliUpdate,
  };
}
