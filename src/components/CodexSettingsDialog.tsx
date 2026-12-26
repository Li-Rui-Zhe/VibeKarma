import { useEffect, useState } from "react";
import {
  BookOpenText, ChevronDown, CircleAlert, CircleCheck, CircleHelp, Eraser, FolderOpen,
  History, LoaderCircle, LockKeyhole, RefreshCw, Terminal, X,
} from "lucide-react";
import { ChatContextAccess } from "./ChatContextAccess";
import { parseCodexIssue } from "../lib/codexIssue";
import { IS_MACOS } from "../lib/platform";
import type { SettingsPatch, SettingsSection } from "../hooks/useSettings";
import type { AppSettings, CodexCliInfo, CodexWindowInfo } from "../types";

import { AppUpdatePanel, type AppUpdater } from "./AppUpdatePanel";

interface CodexSettingsDialogProps {
  updater: AppUpdater;
  unsavedPath: boolean;
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  preferences: Pick<AppSettings, "localOnly" | "readChat" | "diaryName" | "localSession">;
  onSave: (patch: SettingsPatch) => void;
  onForget: () => void;
  generating: boolean;
  path: string;
  pathEdited: boolean;
  info: CodexCliInfo | null;
  saving: boolean;
  checking: boolean;
  updateControls: React.ReactNode;
  windowInfo: CodexWindowInfo | null;
  onCheckPermissions: () => Promise<CodexWindowInfo>;
  onPathChange: (path: string) => void;
  onBrowse: () => void;
  onShowHelp: (message: string) => void;
  onRecheck: () => void;
  onClose: () => void;
}

function CliDetection({ info, checking, onShowHelp }: Pick<CodexSettingsDialogProps, "info" | "checking" | "onShowHelp">) {
  const detecting = checking || !info;
  const source = info?.source;
  const title = source === "desktopBundled" ? "桌面客户端内置 CLI"
    : source === "externalCli" ? "外部 Codex CLI"
    : source === "userConfigured" ? "手动指定的 Codex CLI" : "Codex CLI";

  return (
    <div className="cli-detection" role="status">
      <div className="settings-card__heading">
        <strong><Terminal size={16} aria-hidden="true" />{title}</strong>
        {info?.version && <code>{info.version}</code>}
        {detecting ? (
          <span className="settings-state"><LoaderCircle size={13} className="spin" />检测中</span>
        ) : info.available ? (
          <span className="settings-state settings-state--success"><CircleCheck size={13} />可用</span>
        ) : (
          <span className="settings-state settings-state--warning"><CircleAlert size={13} />不可用</span>
        )}
      </div>
      {info?.path && <code title={info.path}>{info.path}</code>}
      {info && !info.available && !detecting && (
        <>
          <p>{parseCodexIssue(info.message).summary}</p>
          <button className="settings-link" type="button" onClick={() => onShowHelp(info.message)}>
            <CircleHelp size={14} />查看解决提示
          </button>
        </>
      )}
    </div>
  );
}

export function CodexSettingsDialog({
  updater, unsavedPath, section,
  onSection,
  preferences: { localOnly, readChat, diaryName, localSession },
  onForget,
  generating,
  path,
  pathEdited,
  info,
  saving,
  checking,
  updateControls,
  windowInfo,
  onCheckPermissions,
  onPathChange,
  onBrowse,
  onSave,
  onShowHelp,
  onRecheck,
  onClose,
}: CodexSettingsDialogProps) {
  const [name, setName] = useState(diaryName);
  const [confirmForget, setConfirmForget] = useState(false);
  useEffect(() => setConfirmForget(false), [section]);
  const nameEdited = name.trim() !== diaryName;
  const chatUnavailable = section === "chatContext" && !localOnly && readChat &&
    (!windowInfo?.found || windowInfo.accessibilityGranted === false || Boolean(windowInfo.contextWarning));
  const sections = [
    { id: "diary", label: "日记" },
    { id: "chatContext", label: "聊天读取" },
    { id: "cli", label: "Codex CLI" },
    { id: "about", label: "关于" },
  ] as const;

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (!saving && event.target === event.currentTarget) onClose();
    }}>
      <section
        className="settings-dialog"
        onKeyDown={event => { if (event.key === "Escape" && !saving) onClose(); }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <header className="dialog-header">
          <div>
            <h2 id="settings-title">设置</h2>
          </div>
          <div className="settings-sections" role="group" aria-label="设置分类">
            {sections.map(item => (
              <button type="button" key={item.id} disabled={updater.installing} data-update={item.id === "about" && !!updater.update || undefined} aria-pressed={item.id === section} onClick={() => onSection(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          <button type="button" autoFocus onClick={onClose} disabled={saving} aria-label="关闭设置" title="关闭">
            <X size={18} />
          </button>
        </header>

        <div className="settings-dialog__content" key={section}>
          {section === "about" && <AppUpdatePanel updater={updater} blocked={
            nameEdited || unsavedPath ? "请先保存称呼或 CLI 路径，再更新。" :
            generating || saving ? "请等待日记生成或设置保存完成。" : ""
          } />}
          {localOnly && section !== "cli" && section !== "about" && (
            <section className="settings-card">
              <div className="settings-card__heading">
                <strong><BookOpenText size={16} aria-hidden="true" />反馈保存在本机</strong>
              </div>
              <span>你在旧版选择了只保存在本机。启用后，CLI 配置的服务会收到新反馈和部分历史日记。聊天读取默认关闭，旧的本机记录会跳过。</span>
              <button className="dialog-button dialog-button--primary" type="button" disabled={saving || generating}
                onClick={() => onSave({ localOnly: false, readChat: false })}>
                启用 Codex 写日记
              </button>
            </section>
          )}
          {section === "diary" && !localOnly && (
            <>
              <section className="settings-card diary-writing">
                <details className="diary-disclosure">
                  <summary className="settings-card__heading">
                    <strong><BookOpenText size={16} aria-hidden="true" />Codex 自动写日记</strong>
                    <span className="settings-link">Codex 会收到什么？<ChevronDown size={14} aria-hidden="true" /></span>
                  </summary>
                  <p>CLI 配置的服务会收到称呼、本次反馈{readChat && "和可读取的聊天"}，还可能收到最近三篇日记的摘录、一条相关旧反馈，以及过去 24 小时内最近三次奖惩的时间、类型和原因。</p>
                </details>
                <span>Codex 窗口或 CLI 不可用时，奖惩和原因会自动保存在本机。</span>
              </section>
              <label className="diary-name">
                日记中的称呼
                <input
                  type="text"
                  value={name}
                  maxLength={20}
                  placeholder="留空时使用「你」"
                  disabled={saving}
                  onChange={event => setName(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && nameEdited) onSave({ diaryName: name.trim() });
                  }}
                />
              </label>
            </>
          )}
          {section === "chatContext" && !localOnly && (
            <>
              <ChatContextAccess
                key={String(readChat)}
                info={windowInfo}
                onCheck={onCheckPermissions}
                macOS={IS_MACOS}
                enabled={readChat}
                disabled={saving || generating}
                onToggle={enabled => onSave({ readChat: enabled })}
              />
              {readChat && (
                <label className="settings-card session-option">
                  <span className="settings-card__heading">
                    <strong><History size={16} aria-hidden="true" />优先读取本地会话</strong>
                    {generating && <span className="settings-lock"><LockKeyhole size={12} />处理完成后可切换</span>}
                    <input type="checkbox" role="switch" aria-label="优先读取本地会话" aria-describedby="session-description"
                      checked={localSession} disabled={saving || generating}
                      onChange={event => onSave({ localSession: event.target.checked })} />
                  </span>
                  <span id="session-description">
                    写日记时，CLI 配置的服务最多会收到最近 5 轮对话。<br />
                    对话可能包含屏幕外的消息。无法匹配会话时，仅读取窗口文字。
                  </span>
                </label>
              )}
            </>
          )}
          {section === "cli" && (
            <>
              <section className="settings-card cli-settings">
                <CliDetection info={info} checking={checking} onShowHelp={onShowHelp} />
                {info?.available && updateControls}
                {pathEdited && <span className="cli-settings__draft" role="status">路径尚未保存。点击「保存」验证新路径。</span>}
              </section>
              <div className="settings-path-row">
                <label htmlFor="cli-path">CLI 路径</label>
                <input
                  id="cli-path"
                  type="text"
                  disabled={saving}
                  value={path}
                  onChange={(event) => onPathChange(event.target.value)}
                  placeholder="留空时自动检测"
                  spellCheck={false}
                />
                <button className="dialog-button dialog-button--quiet" type="button" disabled={saving} onClick={onBrowse} title="浏览文件">
                  <FolderOpen size={15} />浏览
                </button>
              </div>
            </>
          )}
        </div>

        <footer className="dialog-actions">
          {section === "diary" && (
            <div className="diary-forget">
              {confirmForget && (
                <>
                  <span>保留日记，忘掉过往反馈和旧事。此操作无法撤销。</span>
                  <button type="button" disabled={saving} onClick={() => setConfirmForget(false)}>取消</button>
                </>
              )}
              <button type="button" disabled={saving || generating || nameEdited}
                title={nameEdited ? "请先保存称呼" : undefined}
                onClick={() => confirmForget ? onForget() : setConfirmForget(true)}>
                {!confirmForget && <Eraser size={14} aria-hidden="true" />}
                {confirmForget ? "确认忘掉" : "忘掉以前的事"}
              </button>
            </div>
          )}
          {section === "diary" && !localOnly && nameEdited ? (
            <button className="dialog-button dialog-button--primary" type="button" disabled={saving} onClick={() => onSave({ diaryName: name.trim() })}>
              {saving ? "保存中…" : "保存称呼"}
            </button>
          ) : section !== "cli" ? (
            <button
              className={chatUnavailable ? "dialog-button dialog-button--quiet" : "dialog-button dialog-button--primary"}
              type="button"
              onClick={onClose}
              disabled={saving}
            >
              {chatUnavailable ? "稍后再说" : "完成"}
            </button>
          ) : (
            <>
              <button className="dialog-button dialog-button--quiet" type="button" onClick={onRecheck} disabled={checking || saving || pathEdited}>
                <RefreshCw size={13} className={checking ? "spin" : undefined} />{checking ? "检测中…" : "重新检测"}
              </button>
              <button className="dialog-button dialog-button--quiet" type="button" onClick={() => onSave({ codexPath: null })} disabled={saving}>
                自动检测
              </button>
              <button className="dialog-button dialog-button--primary" type="button" onClick={() => onSave({ codexPath: path.trim() || null })} disabled={saving}>
                {saving && checking ? "保存中…" : "保存"}
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}
