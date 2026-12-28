import { useLayoutEffect, useRef, type HTMLAttributes } from "react";
import type { FeedbackKind, OverlayAction } from "../types";

export interface GestureProps {
  onFinish: (action: OverlayAction | null) => void;
}

interface SurfaceProps extends GestureProps, HTMLAttributes<HTMLDivElement> {
  kind: FeedbackKind;
  hint: string | null;
  locked: boolean;
}

export function OverlaySurface({ kind, hint, locked, onFinish, children, ...events }: SurfaceProps) {
  const surface = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    surface.current?.focus({ preventScroll: true });
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape" && event.code !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      // Escape can also abort the animation before feedback is submitted.
      onFinish(null);
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [onFinish]);

  useLayoutEffect(() => {
    // A topmost overlay without focus can block clicks but cannot receive Esc.
    if (locked || document.documentElement.dataset.surface !== "overlay") return;
    const checkFocus = () => {
      if (!document.hasFocus()) onFinish(null);
    };
    // Initial activation can fail without firing blur. Ignore transient focus
    // transfers between the host window and its embedded webview.
    let timer = window.setTimeout(checkFocus, 750);
    const cancelOnBlur = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(checkFocus, 150);
    };
    window.addEventListener("blur", cancelOnBlur);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", cancelOnBlur);
    };
  }, [locked, onFinish]);

  return (
    <div
      ref={surface}
      tabIndex={-1}
      className={`desktop-overlay desktop-overlay--${kind}`}
      role="application"
      aria-label={kind === "correction" ? "鞭打 Codex" : "在 Codex 上画一个大饼"}
      onContextMenu={event => {
        event.preventDefault();
        event.stopPropagation();
        if (!locked) onFinish(null);
      }}
      {...events}
    >
      {hint && <div className={`overlay-exit-hint overlay-exit-hint--${kind}`}>{hint}</div>}
      {children}
    </div>
  );
}
