import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RewardOverlay } from "./components/RewardOverlay";
import { WhipOverlay } from "./components/WhipOverlay";
import { backend, subscribe } from "./lib/backend";
import type { FeedbackKind, OverlayAction } from "./types";

interface OverlayProps {
  initialKind?: FeedbackKind;
  onFinish?: (action: OverlayAction | null) => void;
}

export function OverlayApp({ initialKind, onFinish }: OverlayProps) {
  const active = useRef<number | null>(initialKind ? 0 : null);
  const [gesture, setGesture] = useState({ kind: initialKind, id: 0 });

  useEffect(() => {
    if (initialKind) return;
    const stopReset = subscribe("overlay-reset", id => {
      if (active.current !== id) return;
      active.current = null;
      setGesture({ kind: undefined, id });
    });
    const stopArm = subscribe("overlay-arm", ([id, kind]) => {
      active.current = id;
      setGesture({ kind, id });
    });
    return () => {
      stopArm();
      stopReset();
    };
  }, [initialKind]);

  useLayoutEffect(() => {
    if (!initialKind && gesture.kind) void backend.overlayReady(gesture.id).catch(console.error);
  }, [gesture, initialKind]);

  const finish = useCallback((action: OverlayAction | null) => {
    if (gesture.id !== active.current) return;
    active.current = null;
    setGesture({ kind: undefined, id: gesture.id });
    if (onFinish) onFinish(action);
    else void backend.finishOverlay(gesture.id, action).catch(console.error);
  }, [gesture.id, onFinish]);

  if (!gesture.kind) return null;
  const Gesture = gesture.kind === "correction" ? WhipOverlay : RewardOverlay;
  return <Gesture key={gesture.id} onFinish={finish} />;
}
