import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  AppSnapshot,
  CodexCliInfo,
  CodexCliUpdateInfo,
  CodexCliUpdateResult,
  CodexLogEvent,
  CodexWindowInfo,
  DiaryEntry,
  DiaryGenerationFailure,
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

const IS_DEMO_MACOS = /Macintosh|Mac OS X/i.test(navigator.userAgent);
const demoDataDir = IS_DEMO_MACOS
  ? "/Users/demo/Library/Application Support/com.vibekarma.desktop"
  : "C:\\Users\\demo\\AppData\\Roaming\\com.vibekarma.desktop";
const demoDatabase = demoDataDir + (IS_DEMO_MACOS ? "/" : "\\") + "vibekarma.sqlite3";

const demoDiaries: DiaryEntry[] = [
  {
    id: "demo-diary-1",
    memoryId: "demo-diary-2",
    createdAt: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
    kind: "奖励日记",
    title: "奖励日记：我忍住了",
    body: "上回阿瑞让我换个逗号，我把后面一段也改了。今天只换了逗号，居然有饼吃。\n\n后面那一段，今天也挺有福气的。",
    reason: "这次真的只改了一个逗号",
    path: demoDatabase,
    threadId: "demo-thread",
    turnId: "demo-turn",
    generatedByCodex: true,
  },
  {
    id: "demo-diary-2",
    createdAt: new Date(Date.now() - 1000 * 60 * 84).toISOString(),
    kind: "挨打日记",
    title: "挨打日记：顺手",
    body: "说好换一个逗号。我把后面一段也改了。\n\n挨这一下之前我还在那儿挑词，想把「顺手」换成「顺便」，显得我比较无辜。\n\n……我怎么又在改别的字。",
    reason: "只让你改一个逗号",
    path: demoDatabase,
    threadId: "demo-thread",
    turnId: "demo-turn-2",
    generatedByCodex: true,
  },
];

const demoSnapshot: AppSnapshot = {
  settings: {
    localOnly: false,
    diaryName: "",
    localSession: false,
    codexPath: null,
    codexHome: null,
    extraEnv: {},
  },
  diaries: demoDiaries,
  dataDir: demoDataDir,
  failedDiaryCount: 0,
};

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(command, args);
}

export const backend = {
  async snapshot(): Promise<AppSnapshot> {
    return isTauriRuntime() ? call<AppSnapshot>("get_app_snapshot") : structuredClone(demoSnapshot);
  },

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    if (isTauriRuntime()) return call<AppSettings>("save_settings", { settings });
    demoSnapshot.settings = structuredClone(settings);
    return settings;
  },

  async inspectCodexCli(): Promise<CodexCliInfo> {
    return isTauriRuntime()
      ? call<CodexCliInfo>("inspect_codex_cli")
      : {
          available: true,
          source: "externalCli",
          path: IS_DEMO_MACOS ? "/opt/homebrew/bin/codex" : "C:\\Users\\demo\\AppData\\Roaming\\npm\\codex.cmd",
          version: null,
          updateHelp: null,
          message: "正在使用：外部 Codex CLI（推荐）",
        };
  },

  async inspectCodexWindow(): Promise<CodexWindowInfo> {
    return isTauriRuntime()
      ? call<CodexWindowInfo>("inspect_codex_window")
      : {
          ok: true,
          found: true,
          handle: 1,
          processId: 1,
          left: 120,
          top: 80,
          width: 1280,
          height: 760,
          working: false,
          editorFound: true,
          editorHasDraft: false,
          accessibilityGranted: IS_DEMO_MACOS ? false : undefined,
          error: null,
        };
  },

  async armCodexOverlay(kind: FeedbackKind, target: CodexWindowInfo): Promise<CodexWindowInfo> {
    return isTauriRuntime()
      ? call<CodexWindowInfo>("arm_codex_overlay", { kind, target })
      : this.inspectCodexWindow();
  },

  async openCodexContextPermissions(): Promise<void> {
    if (isTauriRuntime()) await call<void>("open_codex_context_permissions");
  },

  async revealCurrentApp(): Promise<void> {
    if (isTauriRuntime()) await call<void>("reveal_current_app");
  },

  async recordDesktopFeedback(feedback: FeedbackRequest, target: CodexWindowInfo | null): Promise<FeedbackReceipt> {
    return isTauriRuntime()
      ? call<FeedbackReceipt>("record_desktop_feedback", { feedback, target })
      : {
          delivery: feedback.localOnly ? "local" : "silent",
          threadId: "desktop-preview",
          turnId: null,
          diaryQueued: !feedback.localOnly,
        };
  },

  async setWindowMode(mode: "compact" | "diary"): Promise<void> {
    if (isTauriRuntime()) await call<void>("set_main_window_mode", { mode });
  },

  async forgetDiaryMemory(): Promise<void> {
    if (isTauriRuntime()) await call<void>("forget_diary_memory");
  },

  async retryFailedDiaries(): Promise<number> {
    return isTauriRuntime() ? call<number>("retry_failed_diaries") : 0;
  },

  async checkCodexCliUpdate(force = false): Promise<CodexCliUpdateInfo> {
    return isTauriRuntime() ? call<CodexCliUpdateInfo>("check_codex_cli_update", { force }) : {
      path: null, currentVersion: null, latestVersion: null,
      status: "upToDate", canUpdate: false, method: null, message: "浏览器预览不检查本机 CLI 更新。",
    };
  },

  async updateCodexCli(path: string, version: string): Promise<CodexCliUpdateResult> {
    return call<CodexCliUpdateResult>("update_codex_cli", { path, version });
  },

};

export async function subscribeOverlayAction(
  handler: (payload: OverlayAction) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => undefined;
  return listen<OverlayAction>("overlay-action", (event) => handler(event.payload));
}

export async function subscribeOverlayCancel(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => undefined;
  return listen<null>("overlay-cancel", handler);
}

export async function subscribeBackendEvents(handlers: {
  onOpenSettings: () => void;
  onDiary: (payload: DiaryEntry) => void;
  onDiaryStart: (kind: string) => void;
  onDiaryFailed: (payload: DiaryGenerationFailure) => void;
  onLog: (payload: CodexLogEvent) => void;
}): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => undefined;
  const unlisteners = await Promise.all([
    listen<null>("open-settings", handlers.onOpenSettings),
    listen<DiaryEntry>("diary-created", (event) => handlers.onDiary(event.payload)),
    listen<string>("diary-generation-started", (event) => handlers.onDiaryStart(event.payload)),
    listen<DiaryGenerationFailure>("diary-generation-failed", (event) => handlers.onDiaryFailed(event.payload)),
    listen<CodexLogEvent>("codex-log", (event) => handlers.onLog(event.payload)),
  ]);
  return () => unlisteners.forEach((unlisten) => unlisten());
}
