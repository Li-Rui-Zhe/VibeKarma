import { useEffect, useState } from "react";
import { Minus, Settings2, X } from "lucide-react";
import { Brand } from "./Brand";
import { backend } from "../lib/backend";
import { IS_MACOS } from "../lib/platform";

export type View = "control" | "diary";

interface KarmaHeaderProps {
  view: View;
  hasUpdate?: boolean;
  onOpenSettings?: () => void;
}

export function KarmaHeader({ view, hasUpdate, onOpenSettings }: KarmaHeaderProps) {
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
          className="header-settings" data-update={hasUpdate || undefined}
          type="button"
          onClick={onOpenSettings}
          title={IS_MACOS ? "设置 (⌘,)" : "设置"}
          aria-label={hasUpdate ? "打开设置，有新版本" : "打开设置"}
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

  useEffect(() => backend.watchMaximized(setIsMaximized), []);

  return (
    <div className="window-controls" aria-label="窗口控制">
      <button
        className="window-control"
        type="button"
        onClick={() => void backend.minimizeWindow().catch(error => console.error("无法最小化窗口", error))}
        title="最小化"
        aria-label="最小化窗口"
      >
        <Minus size={17} strokeWidth={1.7} />
      </button>
      <button
        className="window-control"
        type="button"
        onClick={() => void backend.toggleMaximize().then((maximized) => {
          if (maximized !== undefined) setIsMaximized(maximized);
        }).catch(error => console.error("无法切换窗口大小", error))}
        title={isMaximized ? "还原" : "最大化"}
        aria-label={isMaximized ? "还原窗口" : "最大化窗口"}
      >
        <span className={`window-control__maximize ${isMaximized ? "is-restore" : ""}`} aria-hidden="true" />
      </button>
      <button
        className="window-control window-control--close"
        type="button"
        onClick={() => void backend.closeWindow().catch(error => console.error("无法关闭窗口", error))}
        title="关闭"
        aria-label="关闭窗口"
      >
        <X size={18} strokeWidth={1.7} />
      </button>
    </div>
  );
}
