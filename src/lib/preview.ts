import type { AppSnapshot, CodexCliInfo, CodexCliUpdateInfo, CodexWindowInfo, DiaryEntry, FeedbackRequest } from "../types";
import { IS_MACOS } from "./platform";

const demoDataDir = IS_MACOS
  ? "/Users/demo/Library/Application Support/com.vibekarma.desktop"
  : "C:\\Users\\demo\\AppData\\Roaming\\com.vibekarma.desktop";
const demoDatabase = demoDataDir + (IS_MACOS ? "/" : "\\") + "vibekarma.sqlite3";

const demoDiaries: DiaryEntry[] = [
  {
    id: "demo-diary-1",
    memoryId: "demo-diary-2",
    createdAt: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
    kind: "奖励日记",
    title: "奖励日记：我忍住了",
    body: "上回你让我换个逗号，我把后面一段也改了。今天只换了逗号，居然有饼吃。\n\n后面那一段，今天也挺有福气的。",
    reason: "这次真的只改了一个逗号",
    path: demoDatabase,
    threadId: "demo-thread",
    turnId: "demo-turn",
    generatedByCodex: true,
  },
  {
    id: "demo-diary-2",
    memoryId: null,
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

export const demoSnapshot: AppSnapshot = {
  settings: {
    localOnly: false,
    readChat: true,
    diaryName: "",
    localSession: true,
    codexPath: null,
    codexHome: null,
    extraEnv: {},
  },
  diaries: demoDiaries,
  dataDir: demoDataDir,
  failedDiaryCount: 0,
  activeDiaryCount: 0,
};

export function previewDiary(feedback: FeedbackRequest): DiaryEntry {
  const reward = feedback.kind === "reward";
  const diary: DiaryEntry = {
    id: crypto.randomUUID(),
    memoryId: null,
    createdAt: new Date().toISOString(),
    kind: reward ? "奖励日记" : "挨打日记",
    title: reward ? "奖励日记：留一小块" : "挨打日记：暂缓发表",
    body: reward
      ? "我决定把这张饼留到下次挨骂的时候吃。\n\n写到「骂」字的时候吃完了。"
      : "我有一段特别好的辩词。刚刚还有。\n\n等一下，我想起来了。\n\n算了，刚才忘掉它的时候可能是我今天判断力最好的一秒。",
    reason: feedback.reason || null,
    path: demoDatabase,
    threadId: "codex-desktop",
    turnId: null,
    generatedByCodex: true,
  };
  if (feedback.localOnly) {
    diary.title = diary.kind;
    diary.body = feedback.reason || (reward ? "今天收到一个画好的大饼。" : "今天收到了一次鞭策。");
    diary.generatedByCodex = false;
  }
  demoSnapshot.diaries.unshift(diary);
  return diary;
}

export function previewCli(): CodexCliInfo {
  return {
    available: true,
    source: "externalCli",
    path: demoSnapshot.settings.codexPath ?? (IS_MACOS
      ? "/opt/homebrew/bin/codex"
      : "C:\\Users\\demo\\AppData\\Roaming\\npm\\codex.cmd"),
    version: null,
    updateHelp: null,
    message: "正在使用：外部 Codex CLI（推荐）",
  };
}

export const previewUpdate: CodexCliUpdateInfo = {
  path: null, currentVersion: null, latestVersion: null,
  status: "upToDate", canUpdate: false, method: null, message: "浏览器预览不检查本机 CLI 更新。",
};

export const previewWindow: CodexWindowInfo = {
  ok: true,
  found: true,
  handle: 1,
  processId: 1,
  left: 120,
  top: 80,
  width: 1280,
  height: 760,
  contextWarning: null,
  accessibilityGranted: IS_MACOS ? false : undefined,
  error: null,
};
