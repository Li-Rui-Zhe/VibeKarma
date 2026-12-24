import { useCallback, useEffect, useRef, useState } from "react";
import { backend, isTauriRuntime, subscribe } from "../lib/backend";
import type { CodexWindowInfo, DiaryEntry, FeedbackKind, FeedbackRequest, OverlayAction } from "../types";

interface Gesture {
  feedback: FeedbackRequest;
  target: Promise<CodexWindowInfo> | null;
}

interface FeedbackOptions {
  refreshWindow: () => Promise<CodexWindowInfo>;
  refreshCli: () => Promise<unknown>;
  addDiary: (diary: DiaryEntry) => void;
  notify: (message: string | null) => void;
}

export function useFeedback({ refreshWindow, refreshCli, addDiary, notify }: FeedbackOptions) {
  const [feedbackHint, setFeedbackHint] = useState("");
  const [busy, setBusy] = useState<"arming" | "overlay" | "feedback" | null>(null);
  const [activeAction, setActiveAction] = useState<FeedbackKind | null>(null);
  const [inlineGesture, setInlineGesture] = useState<FeedbackKind | null>(null);
  const pending = useRef<Gesture | null>(null);

  const arm = async (kind: FeedbackKind, windowInfo: CodexWindowInfo, localOnly: boolean) => {
    if (busy || pending.current) return;
    notify(null);
    setActiveAction(kind);
    const feedback = { kind, reason: feedbackHint.trim(), localOnly };
    if (!isTauriRuntime() || !windowInfo.found) {
      pending.current = { feedback, target: null };
      setInlineGesture(kind);
      setBusy("overlay");
      return;
    }

    setBusy("arming");
    // Register the pending gesture before dispatching the native command.
    const target = Promise.resolve().then(() => backend.armCodexOverlay(kind, windowInfo, localOnly));
    const gesture = { feedback, target };
    pending.current = gesture;
    try {
      await target;
      if (pending.current === gesture) setBusy("overlay");
    } catch (error) {
      if (pending.current !== gesture) return;
      pending.current = null;
      setBusy(null);
      notify(String(error));
      void refreshWindow();
    }
  };

  const finish = useCallback(async (action: OverlayAction | null) => {
    const gesture = pending.current;
    if (!gesture || (action && action.kind !== gesture.feedback.kind)) return;
    // Consume once, even if the overlay fires before the arm command returns.
    pending.current = null;
    setInlineGesture(null);
    try {
      if (!action) return;
      setBusy("feedback");
      const { feedback } = gesture;
      const armed = await gesture.target;
      const target = feedback.localOnly ? null : armed;
      const receipt = await backend.recordDesktopFeedback(feedback, target);
      setFeedbackHint("");
      if (receipt.diary) addDiary(receipt.diary);
      if (!receipt.diaryQueued) {
        if (!feedback.localOnly) void refreshCli();
        notify("奖惩和原因已保存到本机日记");
      } else {
        notify(receipt.contextWarning
          ? "反馈已记录，本次日记将参考原因和近期日记"
          : "反馈已记录，Codex 正在写日记");
      }
    } catch (error) {
      notify(String(error));
    } finally {
      setBusy(null);
      void refreshWindow();
    }
  }, [addDiary, notify, refreshCli, refreshWindow]);

  useEffect(() => {
    const stopAction = subscribe("overlay-action", finish);
    const stopCancel = subscribe("overlay-cancel", finish);
    return () => {
      stopAction();
      stopCancel();
    };
  }, [finish]);

  return { feedbackHint, setFeedbackHint, busy, activeAction, inlineGesture, arm, finish };
}
