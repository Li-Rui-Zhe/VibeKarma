import { useState } from "react";
import { ChevronDown, CircleAlert, CircleCheck, Copy, Download, LoaderCircle, RefreshCw } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { redactCredentials } from "../lib/codexIssue";
import type { CodexCliUpdateInfo } from "../types";

interface CliUpdatePanelProps {
  info: CodexCliUpdateInfo | null;
  updateHelp?: string | null;
  notify: (message: string) => void;
  checking: boolean;
  updating: boolean;
  disabled: boolean;
  onCheck: () => void;
  onUpdate: () => void;
}

const updateTitles = {
  available: "有新版本",
  upToDate: "已是最新版本",
  checkFailed: "检查更新失败",
  unavailable: "暂时无法更新",
  unknownVersion: "无法比较版本",
};

export function CliUpdatePanel({ info, updateHelp, notify, checking, updating, disabled, onCheck, onUpdate }: CliUpdatePanelProps) {
  const [showHelp, setShowHelp] = useState(false);
  const [manualCopy, setManualCopy] = useState(false);
  const available = info?.status === "available";
  const busy = updating || checking;
  const hasHelp = info && !busy && info.status !== "unavailable";
  const title = updating ? "正在更新 CLI" : checking ? "正在检查更新" : info ? updateTitles[info.status] : "CLI 更新";
  const Icon = busy ? LoaderCircle : available ? Download : info?.status === "upToDate" ? CircleCheck : CircleAlert;
  const prompt = updateHelp && redactCredentials(updateHelp);

  async function copyHelp() {
    if (!prompt) return;
    try {
      await copyText(prompt);
      setManualCopy(false);
      notify("更新说明已复制，可粘贴到 Codex 对话框");
    } catch {
      setManualCopy(true);
    }
  }

  return (
    <div className="cli-update-panel">
      <div className="cli-update-panel__row">
        <span className="cli-update-status" data-status={info?.status} role="status">
          <Icon size={15} className={busy ? "spin" : undefined} aria-hidden="true" />
          {title}{!busy && available && info.latestVersion && ` ${info.latestVersion}`}
        </span>
        {hasHelp && (
          <button className="settings-link" type="button" aria-expanded={showHelp} onClick={() => setShowHelp(!showHelp)}>
            更新帮助<ChevronDown size={14} aria-hidden="true" />
          </button>
        )}
        <button className="dialog-button dialog-button--quiet" type="button" onClick={onCheck} disabled={busy}>
          <RefreshCw size={13} />检查更新
        </button>
        {available && info.canUpdate && (
          <button className="dialog-button dialog-button--primary" type="button" onClick={onUpdate} disabled={disabled || busy}>
            <Download size={13} />{updating ? "更新中…" : "一键更新"}
          </button>
        )}
      </div>
      {hasHelp && showHelp ? (
        <div className="cli-update-help">
          <div className="cli-update-help__meta">
            {info.method && <span>{info.method}</span>}
            {info.latestVersion && !available && <span>官方稳定版 {info.latestVersion}</span>}
            {prompt && (
              <button className="settings-link" type="button" onClick={() => void copyHelp()}>
                <Copy size={13} aria-hidden="true" />复制更新说明
              </button>
            )}
          </div>
          <p>{info.message}</p>
          {info.currentVersion && <span className="cli-update-help__target">当前版本 {info.currentVersion}</span>}
          {info.path && <code className="cli-update-help__target">{info.path}</code>}
          {manualCopy && prompt && (
            <textarea readOnly aria-label="请手动复制更新说明" value={prompt} onFocus={event => event.currentTarget.select()} />
          )}
        </div>
      ) : info && !busy && info.status !== "upToDate" && (
        <p>{info.canUpdate ? "更新成功后会自动重试待写日记。" : info.message}</p>
      )}
    </div>
  );
}
