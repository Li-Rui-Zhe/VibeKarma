import { useEffect, useState } from "react";
import { getName } from "@tauri-apps/api/app";
import { CircleAlert, CircleCheck, Clock3, ExternalLink, FolderOpen, LoaderCircle, RefreshCw } from "lucide-react";
import { backend, isTauriRuntime } from "../lib/backend";
import type { CodexWindowInfo } from "../types";

type Phase = "idle" | "opening" | "waiting" | "checking" | "denied" | "failed";

interface ChatContextAccessProps {
  macOS: boolean;
  info: CodexWindowInfo | null;
  onCheck: () => Promise<CodexWindowInfo>;
}

function describeAccess(info: CodexWindowInfo | null, phase: Phase, appName: string, macOS: boolean) {
  if (!info || phase === "checking") {
    return { label: "检测中", tone: "pending", icon: LoaderCircle, message: "正在检查 Codex 窗口和可读取的文字…" };
  }
  if (!info.ok) {
    return { label: "检测失败", tone: "warning", icon: CircleAlert, message: info.error ?? "暂时无法检测窗口，请稍后重试。" };
  }
  if (!macOS || info.accessibilityGranted) {
    const permission = macOS ? "辅助功能已授权。" : "";
    if (!info.found) {
      return { label: "等待窗口", tone: "pending", icon: Clock3, message: permission + "请打开 Codex 聊天窗口。" };
    }
    if (info.contextWarning) {
      return { label: "暂未读到", tone: "warning", icon: CircleAlert, message: permission + info.contextWarning };
    }
    if (info.sessionToken) {
      return { label: "已匹配", tone: "success", icon: CircleCheck, message: "已匹配本地会话。提交反馈时会再次核对，切换会话后会跳过本次聊天。" };
    }
    return { label: "读取正常", tone: "success", icon: CircleCheck, message: permission + "已读取窗口文字，生成日记时可以参考当前聊天。" };
  }
  if (phase === "opening") {
    return { label: "打开中", tone: "pending", icon: LoaderCircle, message: "正在打开系统设置中的「辅助功能」…" };
  }
  if (phase === "waiting") {
    return {
      label: "等待开启", tone: "pending", icon: Clock3,
      message: `请在辅助功能列表中打开「${appName}」的开关，切回这里后会自动检测。`,
    };
  }
  if (info.accessibilityGranted === undefined) {
    return { label: "检测失败", tone: "warning", icon: CircleAlert, message: info.error ?? "暂时无法获取权限状态，请重新检测。" };
  }
  if (phase === "failed") {
    return { label: "打开失败", tone: "warning", icon: CircleAlert, message: "请重试，或前往「系统设置 → 隐私与安全性 → 辅助功能」。" };
  }
  if (phase === "denied") {
    return {
      label: "未生效", tone: "warning", icon: CircleAlert,
      message: `系统尚未授权当前运行的「${appName}」。开关已打开时，旧版本的授权可能已失效。`,
    };
  }
  return { label: "未开启", tone: "idle", icon: null, message: `允许「${appName}」使用辅助功能，返回后将自动检测聊天读取状态。` };
}

export function ChatContextAccess({ info, onCheck, macOS }: ChatContextAccessProps) {
  const desktop = isTauriRuntime();
  const granted = info?.accessibilityGranted;
  const [appName, setAppName] = useState("当前应用");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);

  useEffect(() => {
    if (desktop && macOS) void getName().then(setAppName).catch(() => setAppName("当前应用"));
  }, [desktop, macOS]);

  useEffect(() => {
    if (granted) {
      setPhase("idle");
      setError(null);
    }
  }, [granted]);

  useEffect(() => {
    if (phase !== "waiting" && phase !== "opening") return;
    const onReturn = () => setPhase("checking");
    window.addEventListener("focus", onReturn);
    return () => window.removeEventListener("focus", onReturn);
  }, [phase]);

  useEffect(() => {
    if (phase !== "checking") return;
    let cancelled = false;
    let retry: number | undefined;
    // macOS can report the previous value immediately after switching back.
    void onCheck().then((result) => {
      if (cancelled) return;
      if (result.accessibilityGranted !== false) {
        setPhase("idle");
        return;
      }
      retry = window.setTimeout(async () => {
        const latest = await onCheck();
        if (!cancelled) setPhase(latest.accessibilityGranted === false ? "denied" : "idle");
      }, 800);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [phase, onCheck]);

  async function openSettings() {
    setError(null);
    setPhase("opening");
    try {
      await backend.openCodexContextPermissions();
      setPhase((current) => current === "opening" ? "waiting" : current);
    } catch (error) {
      setError(String(error));
      setPhase("failed");
    }
  }

  async function revealApp() {
    setRevealing(true);
    setError(null);
    try {
      await backend.revealCurrentApp();
    } catch (error) {
      setError(String(error));
    } finally {
      setRevealing(false);
    }
  }

  const checking = phase === "checking" || !info;
  const busy = phase === "opening" || checking;
  const waiting = phase === "waiting";
  const checkPrimary = waiting || granted === undefined;
  const checkLabel = !macOS || granted ? "重新检测聊天" : "重新检测权限";
  const { label, message, tone, icon: Icon } = describeAccess(info, phase, appName, macOS);

  return (
    <section className={`context-access context-access--${tone}`} aria-labelledby="context-access-title">
      <div className="context-access__header">
        <strong id="context-access-title">当前聊天</strong>
        <span className="context-access__state">
          {Icon && <Icon aria-hidden="true" className={Icon === LoaderCircle ? "spin" : undefined} />}
          {desktop ? label : "网页预览"}
        </span>
      </div>
      <div role="status" aria-atomic="true">
        {desktop ? message : "请在桌面客户端中检测聊天读取状态。"}
      </div>
      {desktop && (
        <div className="context-access__actions">
          {macOS && granted === false && (
            <button
              type="button"
              className={`dialog-button dialog-button--${waiting ? "quiet" : "primary"}`}
              disabled={busy}
              onClick={() => void openSettings()}
            >
              <ExternalLink size={13} />
              {phase === "opening" ? "正在打开…" : waiting ? "重新打开设置" : "打开辅助功能设置"}
            </button>
          )}
          <button
            type="button"
            className={`dialog-button dialog-button--${checkPrimary ? "primary" : "quiet"}`}
            disabled={busy}
            onClick={() => {
              setError(null);
              setPhase("checking");
            }}
          >
            <RefreshCw className={checking ? "spin" : ""} size={13} />
            {checking ? "正在检测…" : waiting ? "我已开启，检测权限" : checkLabel}
          </button>
        </div>
      )}
      {!macOS && info?.contextWarning && (
        <details>
          <summary>如何恢复读取？</summary>
          请让 Codex 和 VibeKarma 都以普通用户身份运行，切换到有消息的聊天，再点「重新检测聊天」。
        </details>
      )}
      {macOS && granted === false && (
        <details open={phase === "denied" || undefined}>
          <summary>开关已打开，仍提示未授权？</summary>
          <ol>
            <li>在访达中确认当前应用的位置，避免选到旧版本。</li>
            <li>在辅助功能列表选中「{appName}」的旧条目，点「−」移除。</li>
            <li>点「+」添加当前应用并开启。若仍未生效，请重启应用。</li>
          </ol>
          {desktop && (
            <button type="button" className="context-access__finder" disabled={revealing || busy} onClick={() => void revealApp()}>
              <FolderOpen size={13} /> {revealing ? "正在定位…" : "在访达中显示当前应用"}
            </button>
          )}
        </details>
      )}
      {error && !granted && <span role="alert">{error}</span>}
    </section>
  );
}
