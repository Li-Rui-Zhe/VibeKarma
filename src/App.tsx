import { useCallback, useEffect, useRef, useState } from "react";
import { Download, LoaderCircle, MessageSquareText, PanelTop, RefreshCw, X } from "lucide-react";
import { OverlayApp } from "./OverlayApp";
import { CliUpdatePanel } from "./components/CliUpdatePanel";
import { CodexErrorDialog } from "./components/CodexErrorDialog";
import { CodexSettingsDialog } from "./components/CodexSettingsDialog";
import { KarmaHeader, type View } from "./components/KarmaHeader";
import { DiaryBook } from "./components/DiaryBook";
import { prepareDiaryBook } from "./lib/diaryPagination";
import { appStatus } from "./lib/appStatus";
import { IS_MACOS } from "./lib/platform";
import { useAppSnapshot } from "./hooks/useAppSnapshot";
import { useDiary } from "./hooks/useDiary";
import { useAppUpdate } from "./hooks/useAppUpdate";
import { useSettings } from "./hooks/useSettings";
import { useCodexWindow } from "./hooks/useCodexWindow";
import { useFeedback } from "./hooks/useFeedback";
import { useCodexCli } from "./hooks/useCodexCli";
import { FeedbackAction } from "./components/FeedbackAction";
import { DiaryTraceIcon } from "./components/EditorialIcons";
import { backend, isTauriRuntime } from "./lib/backend";

function App() {
  const [view, setView] = useState<View>("control");
  const [openingBook, setOpeningBook] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const notify = useCallback((message: string | null) => {
    window.clearTimeout(toastTimer.current);
    setToast(message);
    if (message) toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const cli = useCodexCli(notify);
  const { cliInfo, cliChecking, cliUpdateInfo, updateChecking, cliUpdating, refreshCli, cliError, setCliError } = cli;
  const { onDiaryUpdate, retryingDiaries, retryFailedDiaries } = useDiary({ cli, notify });
  const { snapshot, bootError, loadSnapshot, setSettings, addDiary } = useAppSnapshot(onDiaryUpdate);
  // The first snapshot confirms the native manager has finished initializing.
  // Subsequent diary changes must not launch another CLI process.
  const initialized = snapshot !== null;
  useEffect(() => {
    if (initialized) void refreshCli();
  }, [initialized, refreshCli]);
  const updater = useAppUpdate();
  const settings = useSettings({ settings: snapshot?.settings, setSettings, cli, notify });
  const { section, setSection, pathEdited } = settings;
  const localOnly = Boolean(snapshot?.settings.localOnly);
  const readChat = !localOnly && Boolean(snapshot?.settings.readChat);
  const { codexWindow, detecting, refreshWindow, checkChat } = useCodexWindow(
    view === "control" || section !== null,
    section === "chatContext" && readChat,
    section === "chatContext" && readChat && Boolean(snapshot?.settings.localSession),
  );
  const { feedbackHint, setFeedbackHint, busy, activeAction, inlineGesture, arm, finish } = useFeedback({
    refreshWindow, refreshCli, addDiary, notify,
  });

  const recheckCli = () => {
    void refreshWindow();
    void cli.recheckCli();
  };

  useEffect(() => {
    const mode = view === "diary" ? "diary" : "compact";
    void backend.setWindowMode(mode);
  }, [view]);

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

  const { failedDiaryCount } = snapshot;
  const generating = snapshot.activeDiaryCount > 0;
  const status = appStatus(codexWindow, detecting, cliInfo, cliChecking, cliUpdateInfo, cliUpdating, snapshot.settings);
  const ready = Boolean(codexWindow && (localOnly || cliInfo) && !cliUpdating && !openingBook);
  const generationBusy = generating || busy !== null || retryingDiaries;
  const updateDisabled = cliChecking || updateChecking || generationBusy;
  const updateControls = pathEdited || settings.saving ? null : (
    <CliUpdatePanel
      info={cliUpdateInfo}
      updateHelp={cliInfo?.updateHelp}
      notify={notify}
      checking={updateChecking}
      updating={cliUpdating}
      disabled={updateDisabled}
      onCheck={() => void refreshCli(true)}
      onUpdate={() => void cli.performCliUpdate()}
    />
  );

  const openBook = async () => {
    setOpeningBook(true);
    try {
      await prepareDiaryBook(snapshot.diaries);
      setView("diary");
    } finally {
      setOpeningBook(false);
    }
  };

  return (
    <div className={`karma-app karma-app--${view}`} data-macos={IS_MACOS || undefined}>
      <KarmaHeader view={view} hasUpdate={!!updater.update} onOpenSettings={() => {
        notify(null);
        setSection("diary");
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
              <button
                className="codex-status__action codex-status__action--update"
                type="button"
                disabled={cliUpdating || updateDisabled}
                onClick={() => cliUpdateInfo?.canUpdate ? void cli.performCliUpdate() : setSection("cli")}
              >
                {cliUpdating ? <LoaderCircle className="spin" size={13} /> : <Download size={13} />}
                {cliUpdating ? "更新中…" : cliUpdateInfo?.canUpdate ? "一键更新" : "查看更新"}
              </button>
            ) : status.action === "chat" ? (
              <button className="codex-status__action codex-status__action--settings" type="button" onClick={() => setSection("chatContext")}>
                {codexWindow?.accessibilityGranted === false ? "去设置" : "查看详情"}
              </button>
            ) : null}
            <button
              className="icon-button icon-button--quiet"
              type="button"
              onClick={() => {
                if (readChat) void checkChat();
                else void refreshWindow();
                // Recheck the local binary even if a release lookup is still in flight.
                if (!cliUpdating) void refreshCli(!updateChecking);
              }}
              disabled={detecting || cliChecking || cliUpdating}
              aria-label="重新检测"
              title="重新检测"
            >
              <RefreshCw className={detecting || cliChecking ? "spin" : ""} size={17} />
            </button>
          </section>

          <label className="feedback-hint">
            <MessageSquareText size={16} aria-hidden="true" />
            <input
              type="text"
              value={feedbackHint}
              onChange={event => setFeedbackHint(event.target.value)}
              placeholder="写下原因，或粘贴聊天摘录"
              aria-label="可选反馈原因"
              maxLength={2000}
              disabled={busy !== null}
            />
            {!feedbackHint && <span className="feedback-hint__optional">选填</span>}
            {feedbackHint && (
              <button
                type="button"
                onClick={() => setFeedbackHint("")}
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
                onSelect={selected => {
                  if (ready && codexWindow) {
                    void arm(selected, codexWindow, localOnly || !cliInfo?.available || !codexWindow.ok || !codexWindow.found);
                  }
                }}
              />
            ))}
          </section>

          <footer className="control-footer">
            {busy ? (
              <span className="armed-state" role="status">
                <LoaderCircle className="spin" size={14} />
                {busy === "arming" ? "正在准备动效" : busy === "overlay" ? "按屏幕提示完成手势" : "正在保存反馈"}
              </span>
            ) : toast && !section && !cliError ? (
              <span className="toast" role="status">{toast}</span>
            ) : !localOnly && failedDiaryCount > 0 ? (
              <button className="failed-diary-retry" type="button" disabled={retryingDiaries || cliChecking || cliUpdating} onClick={() => void retryFailedDiaries()}>
                重试日记（{failedDiaryCount}）
              </button>
            ) : generating ? (
              <span className="armed-state" role="status"><LoaderCircle className="spin" size={14} />Codex 正在写日记</span>
            ) : (
              <span className="control-target">
                <PanelTop size={15} />
                {isTauriRuntime() && codexWindow?.found ? "在 Codex 窗口操作" : "在本窗口操作"}
              </span>
            )}
            <button
              type="button"
              className={`diary-command ${generating ? "is-writing" : ""}`}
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

      {inlineGesture && <OverlayApp initialKind={inlineGesture} onFinish={finish} />}

      {section && (
        <CodexSettingsDialog
          updater={updater}
          unsavedPath={settings.unsavedPath}
          section={section}
          onSection={setSection}
          preferences={snapshot.settings}
          onSave={settings.save}
          onForget={settings.forgetMemory}
          generating={generationBusy}
          path={settings.path}
          pathEdited={pathEdited}
          info={cliInfo}
          saving={settings.saving || cliUpdating || updater.installing}
          checking={cliChecking}
          updateControls={updateControls}
          windowInfo={codexWindow}
          onPathChange={settings.setPath}
          onBrowse={settings.browse}
          onShowHelp={setCliError}
          onCheckPermissions={checkChat}
          onRecheck={recheckCli}
          onClose={settings.close}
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
            setSection("cli");
          }}
          notify={notify}
          onRetry={pathEdited ? undefined : recheckCli}
          onClose={() => setCliError(null)}
        />
      )}

      {toast && (view === "diary" || section || cliError) && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

export default App;
