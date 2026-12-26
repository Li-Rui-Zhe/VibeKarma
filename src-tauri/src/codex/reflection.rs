use std::{collections::HashMap, process::Stdio, sync::Arc, time::Duration};

use chrono::{Local, SecondsFormat};
use serde_json::json;
use tauri::ipc::Channel;
use tokio::{io::AsyncWriteExt, time::timeout};

use super::{diagnostics, resolver, CodexManager};
use crate::{
    diary::{diary_prompt, fit_diary_title, parse_diary_response, ReflectionJob},
    models::{
        AppSnapshot, DiaryDraft, DiaryEntry, DiaryProgress, DiaryUpdate, FeedbackDelivery,
        FeedbackRequest,
    },
    storage::{ClaimedDiary, Storage},
};

const REFLECTION_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Default)]
pub(super) struct ReflectionState {
    progress: DiaryProgress,
    retry_context: HashMap<String, String>,
    updates: Option<Channel<DiaryUpdate>>,
}

impl ReflectionState {
    pub(super) fn clear_chat(&mut self) {
        self.retry_context.clear();
    }

    // Install the main window's channel under the same lock as completions.
    // An entry is either in this snapshot or sent on the new channel.
    pub(super) fn subscribe(
        &mut self,
        storage: &Storage,
        updates: Channel<DiaryUpdate>,
    ) -> Result<AppSnapshot, String> {
        let diaries = storage.list_diaries()?;
        self.progress.failed_diary_count = storage.pending_count()?;
        self.updates = Some(updates);
        Ok(AppSnapshot {
            settings: storage.load_settings(),
            diaries,
            data_dir: storage.root().to_string_lossy().into_owned(),
            progress: self.progress,
        })
    }

    fn publish(&self, diary: Option<DiaryEntry>, error: Option<String>) {
        if let Some(updates) = &self.updates {
            let _ = updates.send(DiaryUpdate {
                progress: self.progress,
                diary,
                error,
            });
        }
    }

    fn start(&mut self, count: usize) {
        // Include jobs waiting for a concurrency slot.
        self.progress.active_diary_count += count;
        self.publish(None, None);
    }

    fn claim_pending(&mut self, storage: &Storage) -> Result<Vec<ClaimedDiary>, String> {
        let mut jobs = storage.claim_pending()?;
        for claimed in &mut jobs {
            claimed.job.context = self
                .retry_context
                .remove(&claimed.job.id)
                .unwrap_or_default();
        }
        self.progress.failed_diary_count = 0;
        self.start(jobs.len());
        Ok(jobs)
    }

    fn complete(
        &mut self,
        storage: &Storage,
        mut claimed: ClaimedDiary,
        result: Result<(String, String, bool), String>,
    ) {
        self.progress.active_diary_count -= 1;
        let error = match result.and_then(|diary| Self::save_diary(storage, &claimed, diary)) {
            Ok(entry) => return self.publish(Some(entry), None),
            Err(error) => error,
        };
        let _ = storage.append_event(&json!({
            "at": now_rfc3339(),
            "type": "diary_generation_failed",
            "kind": claimed.job.kind,
        }));
        if storage.load_settings().reads_chat() {
            self.retry_context.insert(
                claimed.job.id.clone(),
                std::mem::take(&mut claimed.job.context),
            );
        }
        let _ = storage.release_memory(&claimed.job.id);
        drop(claimed);
        self.progress.failed_diary_count =
            storage.pending_count().unwrap_or(self.retry_context.len());
        self.publish(None, Some(error));
    }

    fn save_diary(
        storage: &Storage,
        claimed: &ClaimedDiary,
        diary: (String, String, bool),
    ) -> Result<DiaryEntry, String> {
        let job = &claimed.job;
        let (title, body, cited) = diary;
        let draft = DiaryDraft {
            created_at: job.created_at.clone(),
            kind: job.kind.clone(),
            title,
            body,
            reason: job.reason.clone(),
            thread_id: Some("codex-desktop".into()),
            turn_id: None,
            generated_by_codex: true,
        };
        storage
            .finish_diary(claimed, draft, cited)
            .map_err(|e| format!("保存 Codex 日记失败：{e}"))
    }
}

impl CodexManager {
    pub fn lock_for_restart(&self) -> Result<tokio::sync::RwLockWriteGuard<'_, ()>, String> {
        let busy = "正在使用 CLI 或生成日记，请完成后重试。";
        let guard = self.cli_access.try_write().map_err(|_| busy.to_owned())?;
        if self.reflections().progress.active_diary_count > 0 {
            return Err(busy.to_owned());
        }
        Ok(guard)
    }

    pub fn record_local(&self, feedback: &FeedbackRequest) -> Result<DiaryEntry, String> {
        self.storage.write_diary(local_diary(feedback))
    }

    pub async fn try_queue_desktop_reflection(
        self: &Arc<Self>,
        feedback: &FeedbackRequest,
        delivery: FeedbackDelivery,
        context: String,
    ) -> Result<bool, String> {
        // The CLI can disappear after the last status check. Resolve before
        // recording any AI history so fallback entries stay local.
        let _access = self.cli_access.read().await;
        let settings = self.storage.load_settings();
        if settings.local_only {
            return Ok(false);
        }
        let Ok(resolved) = resolver::resolve(&settings).await else {
            return Ok(false);
        };
        let job = ReflectionJob::new(feedback, now_rfc3339(), context);
        let claimed = self.storage.enqueue(job)?;
        if let Err(error) = self.storage.append_event(&json!({
            "at": claimed.job.created_at,
            "type": "desktop_feedback",
            "kind": feedback.kind.event_name(),
            "reason": feedback.reason.trim(),
            "delivery": delivery,
            "diary_intensity": claimed.job.intensity.label(),
        })) {
            self.emit_log("error", error);
        }
        self.reflections().start(1);
        self.spawn_reflection(claimed, Some(resolved));
        Ok(true)
    }

    pub fn retry_failed_reflections(self: &Arc<Self>) -> Result<usize, String> {
        let _access = self
            .cli_access
            .try_read()
            .map_err(|_| "正在更新，请稍后重试。".to_owned())?;
        if self.storage.load_settings().local_only {
            return Ok(0);
        }
        let jobs = self.reflections().claim_pending(&self.storage)?;
        let count = jobs.len();
        for claimed in jobs {
            self.spawn_reflection(claimed, None);
        }
        Ok(count)
    }

    fn spawn_reflection(
        self: &Arc<Self>,
        mut claimed: ClaimedDiary,
        cli: Option<resolver::ResolvedCodex>,
    ) {
        let manager = self.clone();
        tokio::spawn(async move {
            let Ok(_permit) = manager.reflection_slots.acquire().await else {
                return;
            };
            let result = manager
                .generate_desktop_reflection(&mut claimed.job, cli)
                .await;
            manager
                .reflections()
                .complete(&manager.storage, claimed, result);
        });
    }

    async fn generate_desktop_reflection(
        &self,
        job: &mut ReflectionJob,
        cli: Option<resolver::ResolvedCodex>,
    ) -> Result<(String, String, bool), String> {
        let raw = self.run_codex_diary_prompt(job, cli).await?;
        let (title, body, cited) = parse_diary_response(job, &raw)
            .ok_or_else(|| "Codex 返回的日记格式无法解析".to_owned())?;
        Ok((fit_diary_title(job, &title), body, cited))
    }

    async fn run_codex_diary_prompt(
        &self,
        job: &mut ReflectionJob,
        cli: Option<resolver::ResolvedCodex>,
    ) -> Result<String, String> {
        let _access = self.cli_access.read().await;
        let settings = self.storage.load_settings();
        if settings.local_only {
            return Err("日记已暂停。启用 Codex 写日记后可重试。".into());
        }
        if !settings.reads_chat() {
            job.context.clear();
        }
        let prompt = diary_prompt(job, &settings.diary_name);
        let resolved = match cli {
            Some(cli) => cli,
            None => resolver::resolve(&settings).await?,
        };
        let mut command = resolver::build_exec_command(&resolved, self.storage.root())?;
        command
            .current_dir(self.storage.root())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(codex_home) = settings
            .codex_home
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            command.env("CODEX_HOME", codex_home);
        }
        for (key, value) in &settings.extra_env {
            command.env(key, value);
        }

        let mut child = command.spawn().map_err(|error| {
            resolver::with_install_help(format!("无法启动 Codex 日记线程：{error}"))
        })?;
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "无法打开 Codex 日记线程输入".to_owned())?;
        // Drain CLI output while writing the prompt. Both pipes can fill on long chats.
        let send = async {
            let result = stdin.write_all(prompt.as_bytes()).await;
            drop(stdin);
            result
        };
        let (sent, output) = timeout(REFLECTION_TIMEOUT, async {
            tokio::join!(send, child.wait_with_output())
        })
        .await
        .map_err(|_| diagnostics::timeout_failure(&resolved))?;
        let output = output.map_err(|error| format!("Codex 日记线程异常结束：{error}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stdout = String::from_utf8_lossy(&output.stdout);
            return Err(diagnostics::execution_failure(
                &resolved,
                &stderr,
                &stdout,
                &output.status.to_string(),
                &prompt,
            ));
        }
        sent.map_err(|error| format!("无法发送日记提示：{error}"))?;
        let raw = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        if raw.is_empty() {
            return Err("Codex 没有返回日记内容".to_owned());
        }
        Ok(raw)
    }
}

fn local_diary(feedback: &FeedbackRequest) -> DiaryDraft {
    let kind = format!("{}日记", feedback.kind.diary_label());
    let reason = feedback.reason.trim();
    let body = if reason.is_empty() {
        match feedback.kind {
            crate::models::FeedbackKind::Reward => "今天收到一个画好的大饼。",
            crate::models::FeedbackKind::Correction => "今天收到了一次鞭策。",
        }
    } else {
        reason
    };
    DiaryDraft {
        created_at: now_rfc3339(),
        title: kind.clone(),
        kind,
        body: body.into(),
        reason: (!reason.is_empty()).then(|| reason.into()),
        thread_id: None,
        turn_id: None,
        generated_by_codex: false,
    }
}

fn now_rfc3339() -> String {
    Local::now().to_rfc3339_opts(SecondsFormat::Secs, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::FeedbackKind;
    use std::sync::mpsc;
    use uuid::Uuid;

    fn channel() -> (Channel<DiaryUpdate>, mpsc::Receiver<serde_json::Value>) {
        let (tx, rx) = mpsc::channel();
        let channel = Channel::new(move |body| {
            tx.send(body.deserialize().unwrap()).unwrap();
            Ok(())
        });
        (channel, rx)
    }

    #[test]
    fn reload_during_generation_rebinds_updates_and_tracks_retries() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let storage = Storage::new(dir.clone()).unwrap();
        let mut state = ReflectionState::default();
        let (first, old) = channel();
        state.subscribe(&storage, first).unwrap();
        let feedback = FeedbackRequest {
            kind: FeedbackKind::Reward,
            reason: String::new(),
            local_only: false,
        };
        let job = ReflectionJob::new(&feedback, now_rfc3339(), "test context".into());
        let claimed = storage.enqueue(job).unwrap();
        state.start(1);
        assert_eq!(old.try_recv().unwrap()["progress"]["activeDiaryCount"], 1);

        let (second, updates) = channel();
        let snapshot = state.subscribe(&storage, second).unwrap();
        assert_eq!(snapshot.progress.active_diary_count, 1);
        assert_eq!(snapshot.progress.failed_diary_count, 0);
        state.complete(&storage, claimed, Err("test failure".into()));
        let failed = updates.try_recv().unwrap();
        assert_eq!(
            failed["progress"],
            json!({"activeDiaryCount":0,"failedDiaryCount":1})
        );
        assert_eq!(failed["error"], "test failure");

        let retry = state.claim_pending(&storage).unwrap().pop().unwrap();
        assert_eq!(retry.job.context, "test context");
        assert_eq!(
            updates.try_recv().unwrap()["progress"],
            json!({"activeDiaryCount":1,"failedDiaryCount":0})
        );
        state.complete(&storage, retry, Err("retry failed".into()));
        updates.try_recv().unwrap();
        state.clear_chat();
        let retry = state.claim_pending(&storage).unwrap().pop().unwrap();
        assert!(retry.job.context.is_empty());
        updates.try_recv().unwrap();
        state.complete(&storage, retry, Ok(("标题".into(), "正文".into(), false)));
        let done = updates.try_recv().unwrap();
        assert_eq!(done["diary"]["body"], "正文");
        assert_eq!(
            done["progress"],
            json!({"activeDiaryCount":0,"failedDiaryCount":0})
        );
        assert!(old.try_recv().is_err());
        let restored = state.subscribe(&storage, channel().0).unwrap();
        assert_eq!(restored.diaries.len(), 1);
        assert_eq!(restored.progress.failed_diary_count, 0);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
