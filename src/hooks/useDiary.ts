import { useCallback, useState } from "react";
import { backend } from "../lib/backend";
import type { DiaryUpdate } from "../types";
import type { useCodexCli } from "./useCodexCli";

interface DiaryOptions {
  cli: Pick<ReturnType<typeof useCodexCli>, "refreshCli" | "cliChecking" | "cliUpdating" | "setCliError">;
  notify: (message: string) => void;
}

export function useDiary({ cli, notify }: DiaryOptions) {
  const { cliChecking, cliUpdating, refreshCli, setCliError } = cli;
  const [retryingDiaries, setRetryingDiaries] = useState(false);

  const onDiaryUpdate = useCallback(({ error, diary }: DiaryUpdate) => {
    if (error) {
      setCliError(error);
      void refreshCli();
      notify("日记生成失败，处理后可以直接重试");
    } else if (diary) {
      notify("Codex 的新日记写好了");
    }
  }, [notify, refreshCli, setCliError]);

  const retryFailedDiaries = async () => {
    if (retryingDiaries || cliChecking || cliUpdating) return;
    setRetryingDiaries(true);
    try {
      const info = await refreshCli();
      if (!info.available) {
        setCliError(info.message);
        return;
      }
      setCliError(null);
      const count = await backend.retryFailedDiaries();
      notify(count > 0 ? `正在重试 ${count} 篇日记，不会重复记录奖惩` : "没有待重试的日记");
    } catch (error) {
      setCliError(String(error));
    } finally {
      setRetryingDiaries(false);
    }
  };

  return { onDiaryUpdate, retryingDiaries, retryFailedDiaries };
}
