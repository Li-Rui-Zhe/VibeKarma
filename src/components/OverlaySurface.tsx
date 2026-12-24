import { useEffect, type HTMLAttributes } from "react";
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
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (!locked) onFinish(null);
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [locked, onFinish]);

  return (
    <div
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
