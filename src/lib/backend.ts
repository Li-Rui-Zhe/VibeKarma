import { demoSnapshot, previewCli, previewDiary, previewUpdate, previewWindow } from "./preview";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { IS_MACOS } from "./platform";
import type {
  AppSettings,
  AppSnapshot,
  CodexCliInfo,
  CodexCliUpdateInfo,
  CodexCliUpdateResult,
  CodexLogEvent,
  CodexWindowInfo,
  NativeCodexWindowInfo,
  DiaryUpdate,
  SavedSettings,
  FeedbackReceipt,
  FeedbackRequest,
  FeedbackKind,
  OverlayAction,
} from "../types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export const isTauriRuntime = (): boolean => Boolean(window.__TAURI_INTERNALS__);

type UpdateHandler = (result: CodexCliUpdateInfo) => void;

export const backend = {
  async snapshot(onDiary: (update: DiaryUpdate) => void): Promise<AppSnapshot> {
    return isTauriRuntime()
      ? invoke<AppSnapshot>("get_app_snapshot", { onDiary: new Channel(onDiary) })
      : structuredClone(demoSnapshot);
  },

  async saveSettings(settings: AppSettings, onUpdate?: UpdateHandler): Promise<SavedSettings> {
    if (isTauriRuntime()) {
      return invoke<SavedSettings>("save_settings", {
        settings,
        onUpdate: onUpdate ? new Channel(onUpdate) : null,
      });
    }
    demoSnapshot.settings = structuredClone(settings);
    onUpdate?.(previewUpdate);
    return { settings, cli: onUpdate ? previewCli() : null };
  },

  async inspectCodexCli(onUpdate: UpdateHandler, force = false): Promise<CodexCliInfo> {
    if (isTauriRuntime()) {
      return invoke<CodexCliInfo>("inspect_codex_cli", { onUpdate: new Channel(onUpdate), force });
    }
    onUpdate(previewUpdate);
    return previewCli();
  },

  async inspectCodexWindow(checkContext: boolean): Promise<CodexWindowInfo> {
    const info = isTauriRuntime()
      ? await invoke<NativeCodexWindowInfo>("inspect_codex_window", { checkContext })
      : previewWindow;
    return { ...info, contextChecked: checkContext };
  },

  async armCodexOverlay(kind: FeedbackKind, target: CodexWindowInfo, localOnly: boolean): Promise<CodexWindowInfo> {
    return isTauriRuntime()
      ? invoke<NativeCodexWindowInfo>("arm_codex_overlay", { kind, target, localOnly })
      : previewWindow;
  },

  async openCodexContextPermissions(): Promise<void> {
    if (isTauriRuntime()) await invoke<void>("open_codex_context_permissions");
  },

  async revealCurrentApp(): Promise<void> {
    if (isTauriRuntime()) await invoke<void>("reveal_current_app");
  },

  async recordDesktopFeedback(feedback: FeedbackRequest, target: CodexWindowInfo | null): Promise<FeedbackReceipt> {
    return isTauriRuntime()
      ? invoke<FeedbackReceipt>("record_desktop_feedback", { feedback, target })
      : {
          delivery: feedback.localOnly ? "local" : "silent",
          threadId: "desktop-preview",
          turnId: null,
          diaryQueued: !feedback.localOnly,
          diary: previewDiary(feedback),
          contextWarning: null,
        };
  },

  async setWindowMode(mode: "compact" | "diary"): Promise<void> {
    if (isTauriRuntime()) await invoke<void>("set_main_window_mode", { mode });
  },

  async forgetDiaryMemory(): Promise<void> {
    if (isTauriRuntime()) await invoke<void>("forget_diary_memory");
  },

  async retryFailedDiaries(): Promise<number> {
    return isTauriRuntime() ? invoke<number>("retry_failed_diaries") : 0;
  },

  async updateCodexCli(path: string, version: string): Promise<CodexCliUpdateResult> {
    return invoke<CodexCliUpdateResult>("update_codex_cli", { path, version });
  },

  async chooseCliPath() {
    if (!isTauriRuntime()) return null;
    return open({
      title: "选择 Codex CLI",
      multiple: false,
      directory: false,
      filters: IS_MACOS ? undefined : [{ name: "Codex CLI", extensions: ["exe", "cmd", "bat"] }],
    });
  },

  async currentAppBundleName() {
    return isTauriRuntime() ? invoke<string | null>("current_app_bundle_name") : null;
  },

  async overlayReady(id: number) {
    if (isTauriRuntime()) await invoke("overlay_ready", { id });
  },

  async finishOverlay(id: number, action: OverlayAction | null) {
    if (isTauriRuntime()) await invoke("finish_codex_overlay", { id, action });
  },

  async minimizeWindow() {
    if (isTauriRuntime()) await getCurrentWindow().minimize();
  },

  async toggleMaximize() {
    if (!isTauriRuntime()) return;
    const appWindow = getCurrentWindow();
    await appWindow.toggleMaximize();
    return appWindow.isMaximized();
  },

  async closeWindow() {
    if (isTauriRuntime()) await getCurrentWindow().close();
  },

  watchMaximized(onChange: (maximized: boolean) => void) {
    if (!isTauriRuntime()) return;
    const appWindow = getCurrentWindow();
    let active = true;
    const sync = () => {
      void appWindow.isMaximized().then(maximized => {
        if (active) onChange(maximized);
      }).catch(error => console.error("无法读取窗口状态", error));
    };
    sync();
    const subscription = appWindow.onResized(sync);
    return () => {
      active = false;
      void subscription.then(stop => stop());
    };
  },
};

interface BackendEvents {
  "overlay-arm": [number, FeedbackKind];
  "overlay-reset": number;
  "overlay-finished": OverlayAction | null;
  "open-settings": null;
  "codex-log": CodexLogEvent;
}

// React may dispose an effect before Tauri finishes registering the listener.
export function subscribe<K extends keyof BackendEvents>(
  name: K, handler: (payload: BackendEvents[K]) => void,
): UnlistenFn {
  if (!isTauriRuntime()) return () => {};
  let active = true;
  const subscription = listen<BackendEvents[K]>(name, event => {
    if (active) handler(event.payload);
  });
  return () => {
    active = false;
    void subscription.then(stop => stop());
  };
}
