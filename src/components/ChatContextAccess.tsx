import { useEffect, useState } from "react";
import { ChevronDown, CircleAlert, CircleCheck, Clock3, FolderOpen, LoaderCircle, LockKeyhole, MessagesSquare } from "lucide-react";
import { backend, isTauriRuntime } from "../lib/backend";
import type { CodexWindowInfo } from "../types";

type Phase = "idle" | "opening" | "waiting" | "checking" | "denied" | "failed";

interface ChatContextAccessProps {
  macOS: boolean;
  enabled: boolean;
  disabled: boolean;
  onToggle: (enabled: boolean) => void;
  info: CodexWindowInfo | null;
  onCheck: () => Promise<CodexWindowInfo>;
}

function describeAccess(info: CodexWindowInfo | null, phase: Phase, appName: string | null | undefined, macOS: boolean) {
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
    if (!info.contextChecked) {
      return { label: "检测中", tone: "pending", icon: LoaderCircle, message: "正在检测当前聊天…" };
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
  if (info.accessibilityGranted === undefined) {
    return { label: "检测失败", tone: "warning", icon: CircleAlert, message: info.error ?? "暂时无法获取权限状态，请重新检测。" };
  }
  if (phase === "failed") {
    return { label: "打开失败", tone: "warning", icon: CircleAlert, message: "请重试，或前往「系统设置 → 隐私与安全性 → 辅助功能」。" };
  }
  if (appName === null) {
    return {
      label: "开发模式", tone: "pending", icon: CircleAlert,
      message: "当前直接运行开发程序，辅助功能列表可能没有独立条目。请从打包好的 .app 启动后再授权。",
    };
  }
  const target = appName ? `「${appName}」` : "当前应用";
  if (phase === "waiting") {
    return {
      label: "等待开启", tone: "pending", icon: Clock3,
      message: `开启${target}后切回这里，应用会自动检测权限。`,
    };
  }
  if (phase === "denied") {
    return {
      label: "未生效", tone: "warning", icon: CircleAlert,
      message: `系统尚未授权${target}。找不到应用时，请展开「授权帮助」。`,
    };
  }
  return { label: "未授权", tone: "warning", icon: LockKeyhole, message: `请在辅助功能中允许${target}读取当前聊天。` };
}

export function ChatContextAccess({ info, onCheck, macOS, enabled, disabled, onToggle }: ChatContextAccessProps) {
  const desktop = isTauriRuntime();
  const granted = info?.accessibilityGranted;
  const [appName, setAppName] = useState<string | null>();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    if (enabled && desktop && macOS && granted === false) {
      void backend.currentAppBundleName().then(setAppName).catch(error => setError(String(error)));
    }
  }, [desktop, macOS, granted, enabled]);

  useEffect(() => {
    if (granted) {
      setPhase("idle");
      setError(null);
      setShowHelp(false);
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
  const canReveal = desktop && macOS && granted === false && Boolean(appName);
  const hasHelp = canReveal || (desktop && !macOS && Boolean(info?.contextWarning));

  return (
    <section className="settings-card context-access" aria-labelledby="context-access-title">
      <div className="settings-card__heading">
        <strong id="context-access-title"><MessagesSquare size={16} aria-hidden="true" />读取当前聊天</strong>
        {enabled && (
          <span className={`settings-state settings-state--${desktop ? tone : "idle"}`}>
            {desktop && <Icon size={13} aria-hidden="true" className={Icon === LoaderCircle ? "spin" : undefined} />}
            {desktop ? label : "网页预览"}
          </span>
        )}
        <input type="checkbox" role="switch" aria-labelledby="context-access-title"
          checked={enabled} disabled={disabled} onChange={event => onToggle(event.target.checked)} />
      </div>
      <div role="status" aria-atomic="true">
        {!enabled ? "已关闭窗口文字和本地会话读取。Codex 仍会根据奖惩、原因和历史记录写日记。"
          : desktop ? message : "请在桌面客户端中检测聊天读取状态。"}
      </div>
      {enabled && desktop && (
        <div className="context-access__actions">
          {macOS && granted === false && (
            <button
              type="button"
              className={`dialog-button dialog-button--${waiting ? "quiet" : "permission"}`}
              disabled={busy}
              onClick={() => void openSettings()}
            >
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
            {checking ? "正在检测…" : checkLabel}
          </button>
          {hasHelp && (
            <button type="button" className="settings-link" aria-expanded={showHelp} onClick={() => setShowHelp(!showHelp)}>
              {macOS ? "授权帮助" : "如何恢复读取？"}<ChevronDown size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {hasHelp && showHelp && (
        <div className="settings-explanation">
          {macOS ? (
            <>
              <button type="button" className="settings-link" disabled={revealing || busy} onClick={() => void revealApp()}>
                <FolderOpen size={14} aria-hidden="true" />{revealing ? "正在定位…" : "在访达中显示当前应用"}
              </button>
              <p>列表里找不到「{appName}」时，点左下角「+」添加访达中选中的应用。</p>
              <p>已开启但未生效时，先用「−」移除旧条目，再添加当前版本并开启。</p>
            </>
          ) : "请让 Codex 和 VibeKarma 都以普通用户身份运行，切换到有消息的聊天，再点「重新检测聊天」。"}
        </div>
      )}
      {error && !granted && <span role="alert">{error}</span>}
    </section>
  );
}
