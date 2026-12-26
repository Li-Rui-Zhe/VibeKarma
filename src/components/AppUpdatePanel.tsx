import type { useAppUpdate } from "../hooks/useAppUpdate";

export type AppUpdater = ReturnType<typeof useAppUpdate>;

export function AppUpdatePanel({ updater, blocked }: { updater: AppUpdater; blocked: string }) {
  const { version, native, auto, update, progress, checking, installing, error } = updater;
  const status = !native ? "请在桌面应用中检查更新。"
    : checking ? "正在检查更新…"
    : progress === 100 ? "校验通过，正在安装并重启…"
    : installing ? (progress ? "正在下载 " + progress + "%" : "正在准备下载…")
    : error || (update ? "发现新版本 v" + update.version
    : updater.skipped ? "已跳过这个版本，手动检查可再次查看。"
    : updater.checked ? "当前已是最新版本。" : "尚未检查更新。");
  return (
    <section className="settings-card app-update">
      <div className="settings-card__heading">
        <strong>VibeKarma v{version}</strong>
        <button className="dialog-button dialog-button--quiet" disabled={!native || checking || installing}
          onClick={updater.check} type="button">检查更新</button>
      </div>
      <div role="status">{status}</div>
      {installing && <progress aria-label="下载进度" value={progress || undefined} max={100} />}
      {update && !installing && <>
        {update.notes && <div className="app-update-notes">{update.notes}</div>}
        <div>{blocked || "更新后会自动重启，保留本地日记和设置。"}</div>
        <div className="app-update-actions">
          <button type="button" className="dialog-button dialog-button--primary" disabled={checking || !!blocked}
            onClick={updater.install}>更新至 v{update.version} 并重启</button>
          <button type="button" className="dialog-button dialog-button--quiet" disabled={checking}
            onClick={updater.skip}>跳过此版本</button>
        </div>
      </>}
      <label><input type="checkbox" checked={auto} disabled={!native || installing}
        onChange={event => updater.toggle(event.target.checked)} />每天自动检查更新</label>
    </section>
  );
}
