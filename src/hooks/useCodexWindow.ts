import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "../lib/backend";
import type { CodexWindowInfo } from "../types";

function failedWindow(error: unknown): CodexWindowInfo {
  return {
    ok: false, found: false, handle: 0, processId: 0,
    left: 0, top: 0, width: 0, height: 0, contextWarning: null, error: String(error),
  };
}

export function useCodexWindow(active: boolean, chatSettings: boolean, localSession: boolean) {
  const [codexWindow, setCodexWindow] = useState<CodexWindowInfo | null>(null);
  const [detecting, setDetecting] = useState(true);
  const pending = useRef<{ context: boolean; result: Promise<CodexWindowInfo> } | null>(null);

  const inspect = useCallback((context: boolean) => {
    const current = pending.current;
    if (current && (current.context || !context)) return current.result;
    setDetecting(true);
    const result = backend.inspectCodexWindow(context).catch(failedWindow).then(info => {
      // A manual check takes priority over an earlier presence poll.
      if (pending.current?.result === result) {
        pending.current = null;
        setDetecting(false);
        setCodexWindow(previous => {
          if (!context && previous?.contextChecked && previous.found && info.found &&
              previous.handle === info.handle && previous.processId === info.processId &&
              previous.accessibilityGranted === info.accessibilityGranted) {
            return {
              ...info,
              contextChecked: true,
              sessionToken: previous.sessionToken,
              contextWarning: previous.contextWarning,
            };
          }
          return info;
        });
      }
      return info;
    });
    pending.current = { context, result };
    return result;
  }, []);

  const refreshWindow = useCallback(() => inspect(false), [inspect]);
  const checkChat = useCallback(() => inspect(true), [inspect]);

  useEffect(() => {
    if (!active) return;
    const onFocus = () => { void refreshWindow(); };
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(refreshWindow, 5000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [active, refreshWindow]);

  const previousMode = useRef({ chatSettings, localSession });
  useEffect(() => {
    const previous = previousMode.current;
    if (previous.chatSettings !== chatSettings || previous.localSession !== localSession) {
      previousMode.current = { chatSettings, localSession };
      pending.current = null;
      setCodexWindow(info => info && {
        ...info, contextChecked: false, contextWarning: null, sessionToken: undefined,
      });
    }
    if (!active) return;
    if (chatSettings) void checkChat();
    else void refreshWindow();
  }, [active, chatSettings, localSession, checkChat, refreshWindow]);

  useEffect(() => {
    if (chatSettings && codexWindow?.found && !codexWindow.contextChecked) void checkChat();
  }, [chatSettings, codexWindow, checkChat]);

  return { codexWindow, detecting, refreshWindow, checkChat };
}
