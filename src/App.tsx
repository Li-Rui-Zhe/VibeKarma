import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openFile } from "@tauri-apps/plugin-dialog";
import {
  Check,
  Copy,
  ArrowUpRight,
  Download,
  FolderOpen,
  LoaderCircle,
  MessageSquareText,
  Minus,
  PanelTop,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import { OverlayApp } from "./OverlayApp";
import { Brand } from "./components/Brand";
import { ChatContextAccess } from "./components/ChatContextAccess";
import { DiaryBook, prepareDiaryBook } from "./components/DiaryBook";
import { FeedbackAction } from "./components/FeedbackAction";
import { DiaryTraceIcon } from "./components/EditorialIcons";
import {
  backend,
  isTauriRuntime,
  subscribeBackendEvents,
  subscribeOverlayAction,
  subscribeOverlayCancel,
} from "./lib/backend";
import { cliUpdateFailure, codexIssueGuide, parseCodexIssue } from "./lib/codexIssue";
import type {
  AppSnapshot,
  CodexCliInfo,
  CodexCliUpdateInfo,
  CodexWindowInfo,
  DiaryEntry,
  FeedbackKind,
  FeedbackRequest,
} from "./types";

type View = "control" | "diary";
type SettingsSection = "diary" | "cli" | "chatContext";

const SNAPSHOT_TIMEOUT_MS = 5_000;
const SNAPSHOT_ATTEMPTS = 3;
const IS_MACOS = /Macintosh|Mac OS X/i.test(navigator.userAgent);

function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [codexWindow, setCodexWindow] = useState<CodexWindowInfo | null>(null);
  const [view, setView] = useState<View>("control");
  const [feedbackHint, setFeedbackHint] = useState("");
  const [detecting, setDetecting] = useState(true);
  const [busy, setBusy] = useState<"arming" | "overlay" | "feedback" | null>(null);
  const [reflectionCount, setReflectionCount] = useState(0);
  const [failedDiaryCount, setFailedDiaryCount] = useState(0);
  const [retryingDiaries, setRetryingDiaries] = useState(false);
  const [activeAction, setActiveAction] = useState<FeedbackKind | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [settingsPath, setSettingsPath] = useState("");
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [cliInfo, setCliInfo] = useState<CodexCliInfo | null>(null);
  const [cliChecking, setCliChecking] = useState(true);
  const [cliError, setCliError] = useState<string | null>(null);
  const [cliUpdateInfo, setCliUpdateInfo] = useState<CodexCliUpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [cliUpdating, setCliUpdating] = useState(false);
  const updateInFlightRef = useRef(false);
  const updateCheckSequenceRef = useRef(0);
  const feedbackHintRef = useRef("");
  const [inlineGesture, setInlineGesture] = useState<FeedbackKind | null>(null);
  const feedbackTarget = useRef<CodexWindowInfo | null>(null);
  const [openingBook, setOpeningBook] = useState(false);
  const windowCheckInFlightRef = useRef<Promise<CodexWindowInfo> | null>(null);

  const refreshWindow = useCallback(() => {
    if (windowCheckInFlightRef.current) return windowCheckInFlightRef.current;
    setDetecting(true);
    const check = backend.inspectCodexWindow()
      .catch((error) => emptyWindow(String(error)))
      .then((result) => {
        setCodexWindow(result);
        return result;
      })
      .finally(() => {
        windowCheckInFlightRef.current = null;
        setDetecting(false);
      });
    windowCheckInFlightRef.current = check;
    return check;
  }, []);

  const loadSnapshot = useCallback(async () => {
    setBootError(null);
    try {
      const nextSnapshot = await loadSnapshotWithRetry();
      setSnapshot(nextSnapshot);
      setFailedDiaryCount(nextSnapshot.failedDiaryCount);
      setSettingsPath(nextSnapshot.settings.codexPath ?? "");
    } catch (error) {
      setBootError(`初始化失败：${String(error)}`);
    }
  }, []);

  const refreshCliInfo = useCallback(async () => {
    setCliChecking(true);
    try {
      const info = await backend.inspectCodexCli();
      setCliInfo(info);
      return info;
    } catch (error) {
      const message = String(error);
      const info: CodexCliInfo = {
        available: false,
        source: null,
        path: null,
        version: null,
        updateHelp: null,
        message,
      };
      setCliInfo(info);
      return info;
    } finally {
      setCliChecking(false);
    }
  }, []);

  const refreshCliUpdate = useCallback(async (force = false) => {
    const sequence = ++updateCheckSequenceRef.current;
    setUpdateChecking(true);
    try {
      const info = await backend.checkCodexCliUpdate(force);
      if (sequence === updateCheckSequenceRef.current) setCliUpdateInfo(info);
    } catch {
      if (sequence === updateCheckSequenceRef.current) setCliUpdateInfo({
        path: null, currentVersion: null, latestVersion: null,
        status: "checkFailed", canUpdate: false, method: null,
        message: "暂时无法检查 CLI 更新，可以稍后重试。",
      });
    } finally {
      if (sequence === updateCheckSequenceRef.current) setUpdateChecking(false);
    }
  }, []);

  useEffect(() => { void refreshCliUpdate(); }, [refreshCliUpdate]);

  const recheckCli = async () => {
    if (cliChecking || cliUpdating) return;
    void refreshWindow();
    const info = await refreshCliInfo();
    if (info?.available) {
      setCliError(null);
      showToast(setToast, `CLI 已重新检测${info.version ? ` · ${info.version}` : ""}，尚未验证模型调用`);
      void refreshCliUpdate();
    } else if (info) {
      setCliError(info.message);
    }
  };

  const retryFailedDiaries = async () => {
    if (retryingDiaries || cliChecking || cliUpdating) return;
    setRetryingDiaries(true);
    try {
      const info = await refreshCliInfo();
      if (!info?.available) {
        if (info) setCliError(info.message);
        return;
      }
      setCliError(null);
      setFailedDiaryCount(0);
      const count = await backend.retryFailedDiaries();
      showToast(setToast, count > 0 ? `正在重试 ${count} 篇日记，不会重复记录奖惩` : "没有待重试的日记");
    } catch (error) {
      setCliError(String(error));
      void loadSnapshot();
    } finally {
      setRetryingDiaries(false);
    }
  };

  const performCliUpdate = async () => {
    if (updateInFlightRef.current || updateChecking || cliChecking || reflectionCount > 0 || busy || !cliUpdateInfo?.canUpdate || !cliUpdateInfo.path || !cliUpdateInfo.currentVersion) return;
    updateInFlightRef.current = true;
    setCliUpdating(true);
    setCliError(null);
    const previousFailures = failedDiaryCount;
    setFailedDiaryCount(0);
    try {
      const result = await backend.updateCodexCli(cliUpdateInfo.path, cliUpdateInfo.currentVersion);
      setCliInfo(result.cli);
      if (!result.retriedCount) setFailedDiaryCount(previousFailures);
      showToast(setToast, `CLI 已更新至 ${result.cli.version ?? "新版本"}${result.retriedCount > 0 ? `，正在重试 ${result.retriedCount} 篇日记` : ""}`);
      void refreshCliUpdate();
    } catch (error) {
      setCliError(cliUpdateFailure(String(error), cliInfo, cliUpdateInfo));
      const next = await backend.snapshot().catch(() => null);
      if (next) setFailedDiaryCount(next.failedDiaryCount);
      void refreshCliInfo();
      void refreshCliUpdate();
    } finally {
      updateInFlightRef.current = false;
      setCliUpdating(false);
    }
  };

  const deliverFeedback = useCallback(async (kind: FeedbackKind) => {
    const reason = feedbackHintRef.current.trim();
    setBusy("feedback");
    try {
      const target = feedbackTarget.current;
      const feedback: FeedbackRequest = { kind, reason, localOnly: !target };
      const receipt = await backend.recordDesktopFeedback(feedback, target);
      if (!isTauriRuntime()) {
        setSnapshot((current) => appendPreviewDiary(current, feedback));
      }
      feedbackHintRef.current = "";
      setFeedbackHint("");
      if (!receipt.diaryQueued) {
        showToast(setToast, "已保存到本机日记");
        if (isTauriRuntime()) await loadSnapshot();
      } else {
        showToast(setToast, receipt.contextWarning ? "反馈已记录，本次日记将参考原因和近期日记" : "反馈已记录，Codex 正在写日记");
      }
    } catch (error) {
      showToast(setToast, String(error));
    } finally {
      setBusy(null);
      void refreshWindow();
    }
  }, [loadSnapshot, refreshWindow]);

  useEffect(() => {
    void loadSnapshot();
    void refreshWindow();
    void refreshCliInfo();
  }, [loadSnapshot, refreshCliInfo, refreshWindow]);

  useEffect(() => {
    if (view !== "control" && !settingsSection) return;
    if (settingsSection) void refreshWindow();
    window.addEventListener("focus", refreshWindow);
    const timer = window.setInterval(refreshWindow, 5000);
    return () => {
      window.removeEventListener("focus", refreshWindow);
      window.clearInterval(timer);
    };
  }, [refreshWindow, settingsSection, view]);

  useEffect(() => {
    let alive = true;
    let unlistenOverlay: () => void = () => undefined;
    let unlistenOverlayCancel: () => void = () => undefined;
    let unlistenBackend: () => void = () => undefined;
    void subscribeOverlayAction((action) => {
      if (!alive) return;
      void deliverFeedback(action.kind);
    }).then((unlisten) => {
      unlistenOverlay = unlisten;
    });
    void subscribeOverlayCancel(() => {
      if (!alive) return;
      setBusy(null);
      void refreshWindow();
    }).then((unlisten) => {
      unlistenOverlayCancel = unlisten;
    });
    void subscribeBackendEvents({
      onOpenSettings: () => {
        if (alive) setSettingsSection(current => current ?? "diary");
      },
      onDiaryStart: () => {
        if (alive) setReflectionCount((count) => count + 1);
      },
      onDiaryFailed: (failure) => {
        if (!alive) return;
        setReflectionCount((count) => Math.max(0, count - 1));
        setFailedDiaryCount(failure.pendingCount);
        setCliError(failure.message);
        void refreshCliUpdate();
        showToast(setToast, "日记生成失败，处理后可以直接重试");
      },
      onLog: (log) => {
        if (alive && log.level === "error") {
          const cliFailure = /Codex CLI|无法启动 Codex|没有找到可用的 Codex/.test(log.message);
          if (cliFailure) {
            setCliError(log.message);
          }
          showToast(setToast, cliFailure ? "Codex CLI 需要处理，请查看错误提示" : log.message);
        }
      },
      onDiary: (diary) => {
        if (!alive) return;
        setReflectionCount((count) => Math.max(0, count - 1));
        setSnapshot((current) =>
          current
            ? {
                ...current,
                diaries: [diary, ...current.diaries.filter((item) => item.id !== diary.id)]
                  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
              }
            : current,
        );
        showToast(setToast, "Codex 的新日记写好了");
      },
    }).then((unlisten) => {
      unlistenBackend = unlisten;
    });
    return () => {
      alive = false;
      unlistenOverlay();
      unlistenOverlayCancel();
      unlistenBackend();
    };
  }, [deliverFeedback, refreshWindow, refreshCliUpdate]);

  useEffect(() => {
    if (settingsSection === "cli" && !cliUpdating) {
      void refreshCliInfo();
      void refreshCliUpdate();
    }
  }, [refreshCliInfo, refreshCliUpdate, settingsSection, cliUpdating]);

  useEffect(() => {
    const mode = view === "diary" ? "diary" : "compact";
    void backend.setWindowMode(mode);
  }, [view]);

  const localOnly = Boolean(snapshot?.settings.localOnly);
  const status = useMemo(
    () => appStatus(codexWindow, detecting, cliInfo, cliChecking, cliUpdateInfo, cliUpdating, localOnly),
    [cliChecking, cliInfo, codexWindow, detecting, cliUpdateInfo, cliUpdating, localOnly],
  );
  const ready = Boolean(codexWindow && (localOnly || cliInfo) && !cliUpdating && !openingBook);
  const updateDisabled = cliChecking || updateChecking || reflectionCount > 0 || busy !== null || retryingDiaries;
  const pathEdited = settingsSection === "cli" && settingsPath.trim() !== (snapshot?.settings.codexPath ?? "");
  const updateControls = pathEdited || settingsSaving ? null : <CliUpdatePanel
    info={cliUpdateInfo} checking={updateChecking} updating={cliUpdating} disabled={updateDisabled}
    onCheck={() => void refreshCliUpdate(true)} onUpdate={() => void performCliUpdate()}
  />;

  const arm = async (kind: FeedbackKind) => {
    if (!ready || busy || !codexWindow) return;
    setToast(null);
    setActiveAction(kind);
    feedbackTarget.current = !localOnly && cliInfo?.available && codexWindow.found ? codexWindow : null;
    if (!isTauriRuntime() || !codexWindow.found) {
      setInlineGesture(kind);
      setBusy("overlay");
      return;
    }
    setBusy("arming");
    try {
      await backend.armCodexOverlay(kind, codexWindow);
      setBusy(current => current === "arming" ? "overlay" : current);
    } catch (error) {
      setBusy(null);
      showToast(setToast, String(error));
      void refreshWindow();
    }
  };

  const openBook = async () => {
    setOpeningBook(true);
    try {
      await prepareDiaryBook(snapshot?.diaries ?? []);
      setView("diary");
    } finally {
      setOpeningBook(false);
    }
  };

  const forgetMemory = async () => {
    if (settingsSaving) return;
    setSettingsSaving(true);
    try {
      await backend.forgetDiaryMemory();
      setSettingsSection(null);
      showToast(setToast, "以后从头记，原来的日记还在");
    } catch (error) {
      showToast(setToast, String(error));
    } finally {
      setSettingsSaving(false);
    }
  };

  const saveDiarySettings = async (patch: { localOnly: boolean } | { diaryName: string } | { localSession: boolean }) => {
    if (!snapshot || settingsSaving) return;
    setSettingsSaving(true);
    try {
      const settings = await backend.saveSettings({ ...snapshot.settings, ...patch });
      setSnapshot(current => current && { ...current, settings });
      if ("diaryName" in patch) {
        setSettingsSection(null);
        showToast(setToast, settings.diaryName ? "称呼已保存" : "已恢复默认称呼「你」");
      } else {
        await windowCheckInFlightRef.current;
        await refreshWindow();
      }
    } catch (error) {
      showToast(setToast, String(error));
    } finally {
      setSettingsSaving(false);
    }
  };

  const browseCodexCli = async () => {
    try {
      const selected = await openFile({
        title: "选择 Codex CLI",
        multiple: false,
        directory: false,
        ...(IS_MACOS
          ? {}
          : { filters: [{ name: "Codex CLI", extensions: ["exe", "cmd", "bat"] }] }),
      });
      if (typeof selected === "string") setSettingsPath(selected);
    } catch (error) {
      showToast(setToast, `无法打开文件选择器：${String(error)}`);
    }
  };

  const persistCodexPath = async (path: string) => {
    if (!snapshot || settingsSaving || cliUpdating) return;
    setSettingsSaving(true);
    try {
      const settings = await backend.saveSettings({
        ...snapshot.settings,
        codexPath: path.trim() || null,
      });
      setSnapshot((current) => (current ? { ...current, settings } : current));
      setSettingsPath(settings.codexPath ?? "");
      setCliUpdateInfo(null);
      await refreshCliInfo();
      void refreshCliUpdate();
      showToast(setToast, path.trim() ? "Codex CLI 路径已保存" : "已切换为自动检测");
    } catch (error) {
      // A rejected path never replaced the configured CLI on disk.
      setCliError(`路径未保存，仍使用原配置。${String(error)}`);
    } finally {
      setSettingsSaving(false);
    }
  };

  if (!snapshot) {
    return (
      <div className="karma-app karma-app--boot" data-macos={IS_MACOS || undefined}>
        <KarmaHeader view="control" />
        <main className="boot-screen">
          {bootError ? (
            <div className="boot-screen__error" role="alert">
              <span>{bootError}</span>
              <button type="button" onClick={() => void loadSnapshot()}>
                重试
              </button>
            </div>
          ) : (
            <>
              <LoaderCircle className="spin" size={20} />
              <span>正在连接 Codex</span>
            </>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className={`karma-app karma-app--${view}`} data-macos={IS_MACOS || undefined}>
      <KarmaHeader view={view} onOpenSettings={() => {
        setToast(null);
        setSettingsSection("diary");
      }} />

      {view === "control" ? (
        <main className="control-view">
          <section className={`codex-status codex-status--${status.tone}`}>
            <span className="codex-status__lamp" aria-hidden="true" />
            <div className="codex-status__copy" role="status" aria-atomic="true">
              <strong>{status.title}</strong>
              <span title={status.detail}>{status.detail}</span>
            </div>
            {status.action === "cli" && cliInfo ? (
              <button className="codex-status__action" type="button" onClick={() => setCliError(cliInfo.message)}>
                查看解决方案
              </button>
            ) : status.action === "update" ? (
              <button className="codex-status__action codex-status__action--update" type="button" disabled={cliUpdating || updateDisabled} onClick={() => cliUpdateInfo?.canUpdate ? void performCliUpdate() : setSettingsSection("cli")}>
                {cliUpdating ? <LoaderCircle className="spin" size={13} /> : <Download size={13} />}
                {cliUpdating ? "更新中…" : cliUpdateInfo?.canUpdate ? "一键更新" : "查看更新"}
              </button>
            ) : status.action === "chat" ? (
              <button className="codex-status__action codex-status__action--settings" type="button" onClick={() => setSettingsSection("chatContext")}>
                {codexWindow?.accessibilityGranted === false ? "去设置" : "查看详情"}
              </button>
            ) : null}
            <button
              className="icon-button icon-button--quiet"
              type="button"
              onClick={() => {
                void refreshWindow();
                if (!cliUpdating) {
                  void refreshCliInfo();
                  void refreshCliUpdate(true);
                }
              }}
              disabled={detecting || cliChecking || updateChecking || cliUpdating}
              aria-label="重新检测"
              title="重新检测"
            >
              <RefreshCw className={detecting || cliChecking || updateChecking ? "spin" : ""} size={17} />
            </button>
          </section>

          <label className="feedback-hint">
            <MessageSquareText size={16} aria-hidden="true" />
            <input
              type="text"
              value={feedbackHint}
              onChange={(event) => {
                feedbackHintRef.current = event.target.value;
                setFeedbackHint(event.target.value);
              }}
              placeholder="写下原因，或粘贴聊天摘录"
              aria-label="可选反馈原因"
              maxLength={2000}
              disabled={busy !== null}
            />
            {!feedbackHint && <span className="feedback-hint__optional">选填</span>}
            {feedbackHint && (
              <button
                type="button"
                onClick={() => {
                  feedbackHintRef.current = "";
                  setFeedbackHint("");
                }}
                disabled={busy !== null}
                aria-label="清空原因"
                title="清空"
              >
                <X size={15} />
              </button>
            )}
          </label>

          <section className="karma-actions" aria-label="反馈操作">
            {(["correction", "reward"] as const).map(kind => (
              <FeedbackAction
                key={kind}
                kind={kind}
                active={activeAction === kind}
                phase={busy}
                disabled={!ready || busy !== null}
                onSelect={arm}
              />
            ))}
          </section>

          <footer className="control-footer">
            {busy ? (
              <span className="armed-state" role="status">
                <LoaderCircle className="spin" size={14} />
                {busy === "arming" ? "正在准备动效" : busy === "overlay" ? "按屏幕提示完成手势" : "正在保存反馈"}
              </span>
            ) : toast && !settingsSection && !cliError ? (
              <span className="toast" role="status">{toast}</span>
            ) : !localOnly && failedDiaryCount > 0 ? (
              <button className="failed-diary-retry" type="button" disabled={retryingDiaries || cliChecking || cliUpdating} onClick={() => void retryFailedDiaries()}>
                重试日记（{failedDiaryCount}）
              </button>
            ) : reflectionCount > 0 ? (
              <span className="armed-state" role="status"><LoaderCircle className="spin" size={14} />Codex 正在写日记</span>
            ) : (
              <span className="control-target">
                <PanelTop size={15} />
                {isTauriRuntime() && codexWindow?.found ? "在 Codex 窗口操作" : "在本窗口操作"}
              </span>
            )}
            <button
              type="button"
              className={`diary-command ${reflectionCount > 0 ? "is-writing" : ""}`}
              onClick={() => void openBook()}
              disabled={busy !== null || openingBook}
            >
              <DiaryTraceIcon />
              <span className="diary-command__label">{openingBook ? "正在打开…" : "反省日记"}</span>
              <span className="diary-command__count">{snapshot.diaries.length}</span>
            </button>
          </footer>
        </main>
      ) : (
        <DiaryBook
          diaries={snapshot.diaries}
          onBack={() => setView("control")}
        />
      )}

      {inlineGesture && (
        <OverlayApp
          initialKind={inlineGesture}
          onFinish={action => {
            setInlineGesture(null);
            if (action) void deliverFeedback(action.kind);
            else setBusy(null);
          }}
        />
      )}

      {settingsSection && (
        <CodexSettingsDialog
          section={settingsSection}
          onSection={setSettingsSection}
          localOnly={localOnly}
          onModeChange={localOnly => void saveDiarySettings({ localOnly })}
          localSession={snapshot.settings.localSession}
          onSessionChange={localSession => void saveDiarySettings({ localSession })}
          diaryName={snapshot.settings.diaryName}
          onForget={() => void forgetMemory()}
          onSaveName={diaryName => void saveDiarySettings({ diaryName })}
          generating={reflectionCount > 0 || busy !== null || retryingDiaries}
          path={settingsPath}
          pathEdited={pathEdited}
          info={cliInfo}
          saving={settingsSaving || cliUpdating}
          checking={cliChecking || cliUpdating}
          updateControls={updateControls}
          windowInfo={codexWindow}
          onPathChange={setSettingsPath}
          onBrowse={() => void browseCodexCli()}
          onUseAutomatic={() => void persistCodexPath("")}
          onSave={() => void persistCodexPath(settingsPath)}
          onShowHelp={() => cliInfo && setCliError(cliInfo.message)}
          onUpdateHelp={() => cliInfo?.updateHelp && setCliError(cliInfo.updateHelp)}
          onCheckPermissions={refreshWindow}
          onRecheck={recheckCli}
          onClose={() => {
            setSettingsPath(snapshot.settings.codexPath ?? "");
            setSettingsSection(null);
          }}
        />
      )}

      {cliError && (
        <CodexErrorDialog
          message={cliError}
          checking={cliChecking || retryingDiaries || cliUpdating}
          updateControls={updateControls}
          failedDiaryCount={failedDiaryCount}
          onRetryDiaries={() => void retryFailedDiaries()}
          onOpenSettings={() => {
            setCliError(null);
            setSettingsSection("cli");
          }}
          onCopy={() => {
            const issue = parseCodexIssue(cliError);
            if (!issue.copyable) return;
            void copyText(issue.prompt)
              .then(() => showToast(setToast, "已复制：请粘贴到 Codex 对话框并发送"))
              .catch(() => showToast(setToast, "复制失败，请手动选择文本"));
          }}
          onRetry={pathEdited ? undefined : recheckCli}
          onClose={() => setCliError(null)}
        />
      )}

      {toast && (view === "diary" || settingsSection || cliError) && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

interface CliUpdatePanelProps {
  info: CodexCliUpdateInfo | null;
  checking: boolean;
  updating: boolean;
  disabled: boolean;
  onCheck: () => void;
  onUpdate: () => void;
}

function CliUpdatePanel({ info, checking, updating, disabled, onCheck, onUpdate }: CliUpdatePanelProps) {
  return (
    <div className={`cli-update-panel ${info?.status === "available" ? "has-update" : ""}`} role="status">
      <div className="cli-update-panel__heading">
        <span className="cli-update-panel__icon" aria-hidden="true">{updating || checking ? <LoaderCircle className="spin" size={16} /> : info?.status === "upToDate" ? <Check size={16} /> : <Download size={16} />}</span>
        <div>
          <strong>{updating ? "正在更新 CLI" : checking ? "正在检查更新" : info?.status === "available" ? "有新版本可用" : info?.status === "upToDate" ? "CLI 已是最新版本" : "CLI 更新"}</strong>
          <p>{updating ? "正在下载并验证，完成后会自动重试失败日记。" : info?.message ?? "启动时自动检查 CLI 更新。"}</p>
        </div>
      </div>
      {info?.currentVersion && info.latestVersion && (
        <div className="cli-update-panel__versions">
          <span>{info.currentVersion}</span>{info.status === "available" ? <ArrowUpRight size={12} aria-hidden="true" /> : <small>官方稳定版</small>}<span>{info.latestVersion}</span>
          {info.method && <small>{info.method}</small>}
        </div>
      )}
      {info?.path && <details className="cli-update-panel__target"><summary>查看更新位置</summary><code>{info.path}</code><p>{info.canUpdate ? `将通过${info.method ?? "原安装方式"}更新此 CLI，并验证同一路径的版本。` : "请按原安装方式更新。内置 CLI 随桌面客户端更新。"}</p></details>}
      <p className="cli-update-panel__network">需要联网下载；连接失败时请检查网络与代理。</p>
      <div className="cli-update-panel__actions">
        <button className="dialog-button dialog-button--quiet" type="button" onClick={onCheck} disabled={checking || updating}>
          <RefreshCw className={checking ? "spin" : ""} size={13} />
          检查更新
        </button>
        {info?.status === "available" && info.canUpdate && (
          <button className="dialog-button dialog-button--primary" type="button" onClick={onUpdate} disabled={disabled || updating}>
            {updating ? <LoaderCircle className="spin" size={13} /> : <Download size={13} />}
            {updating ? "更新中…" : "一键更新"}
          </button>
        )}
      </div>
    </div>
  );
}

interface CodexSettingsDialogProps {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  localOnly: boolean;
  onModeChange: (localOnly: boolean) => void;
  diaryName: string;
  onForget: () => void;
  localSession: boolean;
  onSessionChange: (enabled: boolean) => void;
  onSaveName: (name: string) => void;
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
  onUseAutomatic: () => void;
  onSave: () => void;
  onShowHelp: () => void;
  onUpdateHelp: () => void;
  onRecheck: () => void;
  onClose: () => void;
}

function CodexSettingsDialog({
  section,
  onSection,
  localOnly,
  onModeChange,
  diaryName,
  onSaveName,
  localSession,
  onSessionChange,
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
  onUseAutomatic,
  onSave,
  onShowHelp,
  onUpdateHelp,
  onRecheck,
  onClose,
}: CodexSettingsDialogProps) {
  const [name, setName] = useState(diaryName);
  const [confirmForget, setConfirmForget] = useState(false);
  useEffect(() => setConfirmForget(false), [section]);
  const nameEdited = name.trim() !== diaryName;
  const chatUnavailable = section === "chatContext" && !localOnly &&
    (!windowInfo?.found || windowInfo.accessibilityGranted === false || Boolean(windowInfo.contextWarning));
  const sections = [
    { id: "diary", label: "日记" },
    { id: "chatContext", label: "聊天读取" },
    { id: "cli", label: "Codex CLI" },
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
              <button type="button" key={item.id} aria-pressed={item.id === section} onClick={() => onSection(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          <button type="button" autoFocus onClick={onClose} disabled={saving} aria-label="关闭设置" title="关闭">
            <X size={18} />
          </button>
        </header>

        <div className="settings-dialog__content" key={section}>
          {section === "diary" && (
            <fieldset className="diary-mode" disabled={saving || generating}>
              <legend>反馈完成后</legend>
              <label>
                <input type="radio" name="mode" checked={!localOnly} onChange={() => onModeChange(false)} />
                <span><strong>让 Codex 写日记</strong>由本机 CLI 配置的服务参考反馈、可读取的聊天、最近三篇日记和至多一条相关旧反馈。还会提供过去 24 小时内最近三次奖惩的时间、类型和已填原因。窗口或 CLI 不可用时仅在本机记录。</span>
              </label>
              <label>
                <input type="radio" name="mode" checked={localOnly} onChange={() => onModeChange(true)} />
                <span><strong>仅在本机记录</strong>将奖惩和填写的内容保存在本机。之后生成日记时也会跳过这些记录。</span>
              </label>
              {generating && <small>本次操作完成后即可切换记录方式。</small>}
            </fieldset>
          )}
          {section === "diary" && !localOnly && (
            <label className="diary-name">
              日记里怎么称呼你？
              <input
                type="text"
                value={name}
                maxLength={20}
                placeholder="例如小瑞、老板，留空用「你」"
                disabled={saving}
                onChange={event => setName(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && nameEdited) onSaveName(name.trim());
                }}
              />
            </label>
          )}
          {section === "diary" && (
            <div className="diary-forget">
              <span>{confirmForget ? "确认重新开始？此操作无法撤销，原来的日记仍可翻阅。" : "忘掉过往反馈和旧事，保留日记。"}</span>
              {confirmForget && (
                <button type="button" disabled={saving} onClick={() => setConfirmForget(false)}>取消</button>
              )}
              <button type="button" disabled={saving || generating || nameEdited}
                title={nameEdited ? "请先保存称呼" : undefined}
                onClick={() => confirmForget ? onForget() : setConfirmForget(true)}>
                {confirmForget ? "确认忘掉" : "忘掉以前的事"}
              </button>
            </div>
          )}
          {section === "chatContext" && (localOnly ? (
            <p className="settings-dialog__recommendation">本机记录模式已暂停聊天读取。要让日记参考聊天，请在「日记」中选择「让 Codex 写日记」。</p>
          ) : (
            <>
              <ChatContextAccess info={windowInfo} onCheck={onCheckPermissions} macOS={IS_MACOS} />
              <label className="session-option">
                <input type="checkbox" checked={localSession} disabled={saving || generating}
                  onChange={event => onSessionChange(event.target.checked)} />
                <span><strong>优先读取本地会话</strong>
                  写日记时，最多将最近 5 轮对话交给 CLI 配置的服务，可能包含屏幕外的消息。无法匹配时只读窗口。
                </span>
              </label>
            </>
          ))}
          {section === "cli" && (
            <>
              <p className="settings-dialog__recommendation" role="status">
                {pathEdited
                  ? "路径尚未保存。下方显示当前配置，点击「保存」验证新路径。"
                  : "使用新模型前建议更新 CLI。更新成功后会自动重试失败日记，无需重新奖惩。"}
              </p>

              <div className={`cli-detection ${info?.available ? "is-ready" : "is-unavailable"}`}>
                {info?.available ? <Check size={16} /> : <LoaderCircle className={!info ? "spin" : ""} size={16} />}
                <div>
                  <strong>{info ? parseCodexIssue(info.message).summary : "正在自动检测 Codex CLI"}</strong>
                  {info?.available && <span>版本：{info.version ?? "未能读取版本"}</span>}
                  {info?.path && <span title={info.path}>{info.path}</span>}
                  {info?.updateHelp && (
                    <button className="cli-detection__help" type="button" onClick={onUpdateHelp}>查看更新帮助</button>
                  )}
                  {info && !info.available && (
                    <button className="cli-detection__help" type="button" onClick={onShowHelp}>
                      查看并复制解决提示
                    </button>
                  )}
                </div>
              </div>

              {updateControls}

              <label className="settings-field">
                <span>手动指定 CLI（可选）</span>
                <div className="settings-path-row">
                  <input
                    type="text"
                    value={path}
                    onChange={(event) => onPathChange(event.target.value)}
                    placeholder="留空时自动检测"
                    spellCheck={false}
                  />
                  <button type="button" onClick={onBrowse} title="浏览文件">
                    <FolderOpen size={17} />
                    浏览
                  </button>
                </div>
              </label>
            </>
          )}
        </div>

        <footer className="dialog-actions">
          {section === "diary" && !localOnly && nameEdited ? (
            <button className="dialog-button dialog-button--primary" type="button" disabled={saving} onClick={() => onSaveName(name.trim())}>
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
                {checking ? "检测中…" : "重新检测"}
              </button>
              <button className="dialog-button dialog-button--quiet" type="button" onClick={onUseAutomatic} disabled={saving}>
                自动检测
              </button>
              <button className="dialog-button dialog-button--primary" type="button" onClick={onSave} disabled={saving}>
                {saving ? "保存中…" : "保存"}
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}

interface CodexErrorDialogProps {
  message: string;
  onCopy: () => void;
  onOpenSettings: () => void;
  onRetry?: () => void;
  onRetryDiaries: () => void;
  failedDiaryCount: number;
  checking: boolean;
  updateControls: React.ReactNode;
  onClose: () => void;
}

function CodexErrorDialog({ message, onCopy, onOpenSettings, onRetry, onRetryDiaries, failedDiaryCount, checking, updateControls, onClose }: CodexErrorDialogProps) {
  const issue = parseCodexIssue(message);
  const guide = codexIssueGuide(issue.kind);
  return (
    <div className="dialog-backdrop dialog-backdrop--error" role="presentation">
      <section className="cli-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="cli-error-title">
        <header className="dialog-header">
          <div>
            <small>{issue.copyable ? "CODEX CLI" : "VIBEKARMA"}</small>
            <h2 id="cli-error-title">{guide.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭错误信息" title="关闭">
            <X size={18} />
          </button>
        </header>
        <div className="cli-error-content">
          {issue.kind !== "updateFailure" && updateControls}
          {issue.kind === "updateFailure" ? (
            <p>可一键复制下方说明，发给 Codex 排查网络或安装路径。</p>
          ) : issue.copyable ? (
            <div className="cli-error-guide">
              <strong>{guide.action}</strong>
              <em>点击“复制解决提示”，粘贴到 Codex 对话框并发送。</em>
            </div>
          ) : (
            <div className="cli-error-guide cli-error-guide--internal">
              <strong>{guide.action}</strong>
            </div>
          )}
          {issue.kind !== "updateFailure" && <div className="cli-error-summary">
            <small>检测结果</small>
            <span>{issue.summary}</span>
          </div>}
          {issue.copyable && (
            <details className="cli-repair-prompt" open={issue.kind === "updateFailure"}>
              <summary>发给 Codex 的修复说明</summary>
              <textarea aria-label="可复制的修复说明" readOnly value={issue.prompt} onFocus={(event) => event.currentTarget.select()} />
            </details>
          )}
          {failedDiaryCount > 0 && (
            <p>有 {failedDiaryCount} 篇日记待重试。重启后仍能续写，届时会用原来的反馈和日记片段。</p>
          )}
          {issue.kind === "updateFailure" && (
            <details className="cli-repair-options">
              <summary>错误详情与更新选项</summary>
              <div className="cli-error-summary"><span>{issue.summary}</span></div>
              {updateControls}
            </details>
          )}
        </div>
        <footer className="dialog-actions">
          {onRetry && <button className="dialog-button dialog-button--quiet" type="button" onClick={onRetry} disabled={checking}>
            <RefreshCw size={15} />
            {checking ? "检测中…" : "重新检测"}
          </button>}
          {failedDiaryCount > 0 && (
            <button className="dialog-button dialog-button--quiet" type="button" onClick={onRetryDiaries} disabled={checking}>
              重试日记
            </button>
          )}
          {issue.copyable ? (
            <>
              <button className="dialog-button dialog-button--quiet" type="button" onClick={onOpenSettings}>
                打开设置
              </button>
              <button className="dialog-button dialog-button--primary" type="button" onClick={onCopy}>
                <Copy size={15} />
                复制解决提示
              </button>
            </>
          ) : null}
        </footer>
      </section>
    </div>
  );
}

interface KarmaHeaderProps {
  view: View;
  onOpenSettings?: () => void;
}

function KarmaHeader({ view, onOpenSettings }: KarmaHeaderProps) {
  if (IS_MACOS && view === "diary") return null;

  return (
    <header className={`karma-header karma-header--${view}`} data-tauri-drag-region="deep">
      {!IS_MACOS && (view === "diary" ? (
        <div className="diary-titlebar__brand">
          <Brand compact />
          <span>VibeKarma</span>
        </div>
      ) : (
        <div className="karma-header__leading">
          <Brand />
        </div>
      ))}
      {view === "control" && onOpenSettings && (
        <button
          className="header-settings"
          type="button"
          onClick={onOpenSettings}
          title={IS_MACOS ? "设置 (⌘,)" : "设置"}
          aria-label="打开设置"
        >
          <Settings2 size={17} />
        </button>
      )}
      {!IS_MACOS && <WindowControls />}
    </header>
  );
}

function WindowControls() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return undefined;
    const appWindow = getCurrentWindow();
    let unlisten: () => void = () => undefined;
    let alive = true;

    const syncMaximizedState = async () => {
      try {
        const maximized = await appWindow.isMaximized();
        if (alive) setIsMaximized(maximized);
      } catch (error) {
        if (alive) console.error("无法读取窗口状态", error);
      }
    };

    void syncMaximizedState();
    void appWindow.onResized(() => {
      void syncMaximizedState();
    }).then((stopListening) => {
      if (alive) {
        unlisten = stopListening;
      } else {
        stopListening();
      }
    });

    return () => {
      alive = false;
      unlisten();
    };
  }, []);

  return (
    <div className="window-controls" aria-label="窗口控制">
      <button
        className="window-control"
        type="button"
        onClick={() => void minimizeMainWindow()}
        title="最小化"
        aria-label="最小化窗口"
      >
        <Minus size={17} strokeWidth={1.7} />
      </button>
      <button
        className="window-control"
        type="button"
        onClick={() => void toggleMainWindowMaximize().then((maximized) => {
          if (maximized !== undefined) setIsMaximized(maximized);
        })}
        title={isMaximized ? "还原" : "最大化"}
        aria-label={isMaximized ? "还原窗口" : "最大化窗口"}
      >
        <span className={`window-control__maximize ${isMaximized ? "is-restore" : ""}`} aria-hidden="true" />
      </button>
      <button
        className="window-control window-control--close"
        type="button"
        onClick={() => void closeMainWindow()}
        title="关闭"
        aria-label="关闭窗口"
      >
        <X size={18} strokeWidth={1.7} />
      </button>
    </div>
  );
}

async function minimizeMainWindow() {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().minimize();
  } catch (error) {
    console.error("无法最小化窗口", error);
  }
}

async function toggleMainWindowMaximize() {
  if (!isTauriRuntime()) return;
  try {
    const appWindow = getCurrentWindow();
    await appWindow.toggleMaximize();
    return await appWindow.isMaximized();
  } catch (error) {
    console.error("无法切换窗口大小", error);
  }
}

async function closeMainWindow() {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().close();
  } catch (error) {
    console.error("无法关闭窗口", error);
  }
}

async function loadSnapshotWithRetry(): Promise<AppSnapshot> {
  let lastError: unknown = new Error("无法读取应用状态");
  for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt += 1) {
    try {
      return await withTimeout(backend.snapshot(), SNAPSHOT_TIMEOUT_MS);
    } catch (error) {
      lastError = error;
      if (attempt < SNAPSHOT_ATTEMPTS - 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 300));
      }
    }
  }
  throw lastError;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("读取应用状态超时")), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

interface AppStatus {
  title: string;
  detail: string;
  tone: "ready" | "checking" | "offline" | "update";
  action?: "cli" | "chat" | "update";
}

function appStatus(
  info: CodexWindowInfo | null,
  detecting: boolean,
  cliInfo: CodexCliInfo | null,
  cliChecking: boolean,
  updateInfo: CodexCliUpdateInfo | null,
  updating: boolean,
  localOnly: boolean,
): AppStatus {
  if (updating) return { tone: "checking", title: "正在更新 CLI", detail: "完成后会重新检测", action: "update" };
  if (detecting && !info) return { tone: "checking", title: "正在寻找 Codex", detail: "正在检测桌面窗口" };
  if (localOnly) return { tone: "ready", title: "仅在本机记录", detail: "奖惩和填写的内容会保存到反省日记" };
  if (cliChecking && !cliInfo) return { tone: "checking", title: "正在检查 Codex CLI", detail: "正在检测日记生成功能" };
  if (!cliInfo?.available) return { tone: "update", title: "Codex CLI 不可用", detail: "你可以先在本机记录反馈", action: "cli" };
  if (!info?.ok) return { tone: "offline", title: "窗口检测失败", detail: "可以在本窗口操作，反馈会保存在本机", action: "chat" };
  if (!info.found) return { tone: "update", title: "等待 Codex 窗口", detail: "可以在本窗口操作，反馈会保存在本机" };
  if (info.accessibilityGranted === false) return { tone: "update", title: "Codex 已连接", detail: "辅助功能未授权，日记将参考填写的原因和近期日记", action: "chat" };
  if (info.contextWarning) return { tone: "update", title: "Codex 已连接", detail: "暂时读不到聊天，日记将参考填写的原因和近期日记", action: "chat" };
  if (updateInfo?.status === "available") return {
    tone: "update", title: "Codex CLI 有新版本",
    detail: `${updateInfo.currentVersion} → ${updateInfo.latestVersion} · 可继续使用当前版本`, action: "update",
  };
  return { tone: "ready", title: "Codex 已连接", detail: info.sessionToken ? "已匹配本地会话，写日记时将核对并读取最近对话" : "已读取窗口文字，日记可以参考当前聊天" };
}

function emptyWindow(error: string): CodexWindowInfo {
  return {
    ok: false,
    found: false,
    handle: 0,
    processId: 0,
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    working: false,
    editorFound: false,
    editorHasDraft: false,
    error,
  };
}

function appendPreviewDiary(snapshot: AppSnapshot | null, feedback: FeedbackRequest): AppSnapshot | null {
  if (!snapshot) return snapshot;
  const reward = feedback.kind === "reward";
  const diary: DiaryEntry = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    kind: reward ? "奖励日记" : "挨打日记",
    title: reward ? "奖励日记：留一小块" : "挨打日记：暂缓发表",
    body: reward
      ? "我决定把这张饼留到下次挨骂的时候吃。\n\n写到「骂」字的时候吃完了。"
      : "我有一段特别好的辩词。刚刚还有。\n\n等一下，我想起来了。\n\n算了，刚才忘掉它的时候可能是我今天判断力最好的一秒。",
    reason: feedback.reason || null,
    path: snapshot.diaries[0]?.path ?? "",
    threadId: "codex-desktop",
    turnId: null,
    generatedByCodex: true,
  };
  if (feedback.localOnly) {
    diary.title = diary.kind;
    diary.body = feedback.reason || (reward ? "今天收到一个画好的大饼。" : "今天收到了一次鞭策。");
    diary.generatedByCodex = false;
  }
  return { ...snapshot, diaries: [diary, ...snapshot.diaries] };
}

function showToast(
  setter: React.Dispatch<React.SetStateAction<string | null>>,
  message: string,
) {
  setter(message);
  window.setTimeout(() => setter((current) => (current === message ? null : current)), 3600);
}

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch { /* Fall back to the desktop WebView's copy command. */ }
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    if (!document.execCommand("copy")) throw new Error("无法写入剪贴板");
  } finally { textarea.remove(); }
}

export default App;
