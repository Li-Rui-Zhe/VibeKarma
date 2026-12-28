import type { AppSettings, CodexCliInfo, CodexCliUpdateInfo, CodexWindowInfo } from "../types";

interface AppStatus {
  title: string;
  detail: string;
  tone: "ready" | "checking" | "offline" | "update";
  action?: "cli" | "chat" | "update";
}

export function appStatus(
  info: CodexWindowInfo | null,
  detecting: boolean,
  cliInfo: CodexCliInfo | null,
  cliChecking: boolean,
  updateInfo: CodexCliUpdateInfo | null,
  updating: boolean,
  { localOnly, readChat }: Pick<AppSettings, "localOnly" | "readChat">,
): AppStatus {
  if (updating) return { tone: "checking", title: "正在更新 CLI", detail: "完成后会重新检测", action: "update" };
  if (detecting && !info) return { tone: "checking", title: "正在寻找 Codex", detail: "正在检测桌面窗口" };
  if (localOnly) return { tone: "ready", title: "反馈保存在本机", detail: "可在「设置 → 日记」启用 Codex 写日记" };
  if (cliChecking && !cliInfo?.available) return { tone: "checking", title: "正在检查 Codex CLI", detail: "正在检测日记生成功能" };
  if (!cliInfo?.available) return { tone: "update", title: "Codex CLI 不可用", detail: "奖惩和原因会自动保存在本机", action: "cli" };
  if (!info?.ok) return { tone: "offline", title: "窗口检测失败", detail: "可以在本窗口操作，反馈会保存在本机", action: "chat" };
  if (!info.found) return { tone: "update", title: "等待 Codex 窗口", detail: "可以在本窗口操作，反馈会保存在本机" };
  if (readChat && info.accessibilityGranted === false) return { tone: "update", title: "Codex 已连接", detail: "辅助功能未授权，日记将参考填写的原因和近期日记", action: "chat" };
  if (readChat && info.contextWarning) return { tone: "update", title: "Codex 已连接", detail: "暂时读不到聊天，日记将参考填写的原因和近期日记", action: "chat" };
  if (updateInfo?.status === "available") return {
    tone: "update", title: "Codex CLI 有新版本",
    detail: `${updateInfo.currentVersion} → ${updateInfo.latestVersion} · 可继续使用当前版本`, action: "update",
  };
  if (!readChat) return { tone: "ready", title: "Codex 已连接", detail: "聊天读取已关闭，Codex 会根据反馈和历史记录写日记" };
  if (!info.contextChecked) return {
    tone: "ready", title: "Codex 已连接", detail: "提交反馈时读取聊天，可在设置中检测读取状态",
  };
  return { tone: "ready", title: "Codex 已连接", detail: info.sessionToken ? "上次检测已匹配本地会话，互动时会重新核对" : "上次检测已读到窗口文字，提交时会重新读取" };
}
