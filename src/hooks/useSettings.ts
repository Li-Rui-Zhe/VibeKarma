import { useEffect, useState } from "react";
import { backend, isTauriRuntime, subscribe } from "../lib/backend";
import type { AppSettings } from "../types";
import type { useCodexCli } from "./useCodexCli";

interface SettingsOptions {
  settings?: AppSettings;
  setSettings: (settings: AppSettings) => void;
  cli: Pick<ReturnType<typeof useCodexCli>, "refreshCli" | "cliUpdating" | "saveCliPath" | "setCliError">;
  notify: (message: string) => void;
}

export type SettingsSection = "diary" | "cli" | "chatContext" | "about";
export type SettingsPatch =
  | { localOnly: false; readChat: false }
  | { readChat: boolean }
  | { diaryName: string }
  | { localSession: boolean }
  | { codexPath: string | null };

export function useSettings({ settings, setSettings, cli, notify }: SettingsOptions) {
  const [section, setSection] = useState<SettingsSection | null>(null);
  const [draftPath, setDraftPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { refreshCli, cliUpdating, saveCliPath, setCliError } = cli;
  const savedPath = settings?.codexPath ?? "";
  const path = draftPath ?? savedPath;
  const pathEdited = section === "cli" && path.trim() !== savedPath;

  useEffect(() => subscribe("open-settings", () => setSection(current => current ?? "diary")), []);
  useEffect(() => {
    if (section === "cli") void refreshCli();
  }, [refreshCli, section]);

  const close = () => {
    setDraftPath(null);
    setSection(null);
  };

  const save = async (patch: SettingsPatch) => {
    if (!settings || saving || cliUpdating) return;
    setSaving(true);
    try {
      const next = { ...settings, ...patch };
      if ("codexPath" in patch) {
        setSettings(await saveCliPath(next));
        setDraftPath(null);
        notify(patch.codexPath ? "Codex CLI 路径已保存" : "已切换为自动检测");
      } else {
        const saved = await backend.saveSettings(next);
        setSettings(saved.settings);
        if ("diaryName" in patch) {
          close();
          notify(saved.settings.diaryName ? "称呼已保存" : "已恢复默认称呼「你」");
        }
      }
    } catch (error) {
      if ("codexPath" in patch) setCliError(`路径未保存，仍使用原配置。${String(error)}`);
      else notify(String(error));
    } finally {
      setSaving(false);
    }
  };

  const forgetMemory = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await backend.forgetDiaryMemory();
      close();
      notify("以后从头记，原来的日记还在");
    } catch (error) {
      notify(String(error));
    } finally {
      setSaving(false);
    }
  };

  const browse = async () => {
    if (!isTauriRuntime()) {
      notify("请在桌面客户端中选择 CLI 文件");
      return;
    }
    try {
      const selected = await backend.chooseCliPath();
      if (selected !== null) setDraftPath(selected);
    } catch (error) {
      notify(`无法打开文件选择器：${String(error)}`);
    }
  };

  return {
    section, setSection, close, saving, save, forgetMemory,
    path, pathEdited, unsavedPath: path.trim() !== savedPath, setPath: setDraftPath, browse,
  };
}
