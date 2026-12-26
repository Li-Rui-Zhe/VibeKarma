// Generated from Rust IPC models. See docs/DEVELOPMENT.md.

export type AppUpdateInfo = { version: string, notes: string, };

export type AppSettings = { localOnly: boolean, readChat: boolean, diaryName: string, localSession: boolean, codexPath: string | null, codexHome: string | null, extraEnv: { [key in string]: string }, };

export type AppSnapshot = { settings: AppSettings, diaries: Array<DiaryEntry>, dataDir: string, activeDiaryCount: number, failedDiaryCount: number, };

export type DiaryProgress = { activeDiaryCount: number, failedDiaryCount: number, };

export type DiaryEntry = { memoryId: string | null, id: string, createdAt: string, kind: string, title: string, body: string, reason: string | null, path: string, threadId: string | null, turnId: string | null, generatedByCodex: boolean, };

export type DiaryUpdate = { progress: DiaryProgress, diary: DiaryEntry | null, error: string | null, };

export type FeedbackKind = "reward" | "correction";

export type FeedbackDelivery = "local" | "silent";

export type FeedbackRequest = { kind: FeedbackKind, reason: string, localOnly: boolean, };

export type FeedbackReceipt = { delivery: FeedbackDelivery, threadId: string, turnId: string | null, diaryQueued: boolean, diary?: DiaryEntry | null, contextWarning: string | null, };

export type SavedSettings = { settings: AppSettings, cli: CodexCliInfo | null, };

export type NativeCodexWindowInfo = { ok: boolean, found: boolean, handle: number, processId: number, left: number, top: number, width: number, height: number, contextWarning: string | null, sessionToken?: string | null, accessibilityGranted?: boolean | null, error: string | null, };

export type CodexSource = "userConfigured" | "externalCli" | "desktopBundled";

export type CodexCliInfo = { available: boolean, source: CodexSource | null, path: string | null, version: string | null, updateHelp: string | null, message: string, };

export type CliUpdateStatus = "unavailable" | "checkFailed" | "upToDate" | "available" | "unknownVersion";

export type CodexCliUpdateInfo = { path: string | null, currentVersion: string | null, latestVersion: string | null, status: CliUpdateStatus, canUpdate: boolean, method: string | null, message: string, };

export type CodexCliUpdateResult = { cli: CodexCliInfo, retriedCount: number, };

export type CodexLogEvent = { level: string, message: string, };
