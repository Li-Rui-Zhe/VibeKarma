import { useCallback, useEffect, useRef, useState } from "react";
import { RewardOverlay } from "./components/RewardOverlay";
import { WhipOverlay } from "./components/WhipOverlay";
import { backend, subscribe } from "./lib/backend";
import type { FeedbackKind, OverlayAction } from "./types";

interface OverlayProps {
  initialKind?: FeedbackKind;
  onFinish?: (action: OverlayAction | null) => void;
}

export function OverlayApp({ initialKind, onFinish }: OverlayProps) {
  const version = useRef(0);
  const [gesture, setGesture] = useState({ kind: initialKind, id: 0 });

  useEffect(() => {
    if (initialKind) return;
    return subscribe("overlay-arm", kind => {
      // Remount even for consecutive gestures of the same kind.
      version.current += 1;
      setGesture({ kind, id: version.current });
    });
  }, [initialKind]);

  const finish = useCallback((action: OverlayAction | null) => {
    if (gesture.id !== version.current) return;
    version.current += 1;
    setGesture({ kind: undefined, id: version.current });
    if (onFinish) onFinish(action);
    else void backend.finishOverlay(action);
  }, [gesture.id, onFinish]);

  if (!gesture.kind) return null;
  const Gesture = gesture.kind === "correction" ? WhipOverlay : RewardOverlay;
  return <Gesture key={gesture.id} onFinish={finish} />;
}
