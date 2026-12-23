use std::{
    collections::HashMap,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};

use chrono::{Local, SecondsFormat};
use serde_json::json;
use tauri::{AppHandle, Emitter};
use tokio::{
    io::AsyncWriteExt,
    sync::{RwLock, Semaphore},
    time::timeout,
};

use crate::{
    diary::{diary_prompt, fit_diary_title, parse_diary_response, ReflectionJob},
    models::{
        AppSettings, AppSnapshot, CodexCliInfo, CodexCliUpdateInfo, CodexCliUpdateResult,
        CodexLogEvent, DiaryDraft, DiaryGenerationFailure, FeedbackRequest,
    },
    storage::{ClaimedDiary, Storage},
};

mod diagnostics;
#[cfg(target_os = "macos")]
mod macos;
mod resolver;
mod updater;
#[cfg(target_os = "windows")]
mod windows;

const REFLECTION_TIMEOUT: Duration = Duration::from_secs(300);
pub struct CodexManager {
    app: AppHandle,
    storage: Arc<Storage>,
    reflection_slots: Semaphore,
    retry_context: Mutex<HashMap<String, String>>,
    cli_updater: updater::CliUpdater,
    cli_access: RwLock<()>,
}

impl CodexManager {
    pub fn new(app: AppHandle, storage: Arc<Storage>) -> Self {
        Self {
            app,
            storage,
            reflection_slots: Semaphore::new(2),
            retry_context: Mutex::default(),
            cli_updater: updater::CliUpdater::default(),
            cli_access: RwLock::new(()),
        }
    }

    pub async fn app_snapshot(&self) -> Result<AppSnapshot, String> {
        Ok(AppSnapshot {
            settings: self.storage.load_settings(),
            diaries: self.storage.list_diaries(),
            data_dir: self.storage.root().to_string_lossy().into_owned(),
            failed_diary_count: self.storage.pending_count()?,
        })
    }

    pub async fn save_settings(&self, settings: AppSettings) -> Result<AppSettings, String> {
        let _access = self.cli_access.read().await;
        validate_settings(&settings)?;
        if self.storage.load_settings().codex_path != settings.codex_path
            && settings
                .codex_path
                .as_deref()
                .is_some_and(|path| !path.trim().is_empty())
        {
            let info = resolver::inspect(&settings).await;
            if !info.available {
                return Err(info.message);
            }
        }
        self.storage.save_settings(&settings)?;
        Ok(settings)
    }

    pub async fn codex_cli_info(&self) -> CodexCliInfo {
        let _access = self.cli_access.read().await;
        resolver::inspect(&self.storage.load_settings()).await
    }

    pub async fn check_cli_update(&self, force: bool) -> CodexCliUpdateInfo {
        let _access = self.cli_access.read().await;
        self.cli_updater
            .check(&self.storage.load_settings(), force)
            .await
    }

    pub async fn update_cli(
        self: &Arc<Self>,
        path: &str,
        version: &str,
    ) -> Result<CodexCliUpdateResult, String> {
        let access = self
            .cli_access
            .try_write()
            .map_err(|_| "正在检测 CLI 或生成日记，请等待完成后再更新。".to_owned())?;
        let cli = self
            .cli_updater
            .apply(
                &self.storage.load_settings(),
                path,
                version,
                &self.storage.root().join("cli-update-cache"),
            )
            .await?;
        drop(access);
        let retried_count = self.retry_failed_reflections().unwrap_or_else(|error| {
            self.emit_log("error", error);
            0
        });
        Ok(CodexCliUpdateResult { cli, retried_count })
    }

    pub fn list_diaries(&self) -> Vec<crate::models::DiaryEntry> {
        self.storage.list_diaries()
    }

    pub fn chat_settings(&self) -> AppSettings {
        self.storage.load_settings()
    }

    pub fn local_only(&self) -> bool {
        self.storage.load_settings().local_only
    }

    pub fn record_local(&self, feedback: &FeedbackRequest) -> Result<String, String> {
        self.storage
            .write_diary(local_diary(feedback))
            .map(|entry| entry.id)
    }

    pub fn queue_desktop_reflection(
        self: &Arc<Self>,
        feedback: &FeedbackRequest,
        delivery: &str,
        context: String,
    ) -> Result<(), String> {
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
        self.spawn_reflection(claimed);
        Ok(())
    }

    pub fn forget_diary_memory(&self) -> Result<(), String> {
        self.storage.forget_memory()
    }

    pub fn retry_failed_reflections(self: &Arc<Self>) -> Result<usize, String> {
        if self.local_only() {
            return Ok(0);
        }
        let mut contexts = self
            .retry_context
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        let jobs = self.storage.claim_pending()?;
        let count = jobs.len();
        for mut claimed in jobs {
            claimed.job.context = contexts.remove(&claimed.job.id).unwrap_or_default();
            self.spawn_reflection(claimed);
        }
        Ok(count)
    }

    fn spawn_reflection(self: &Arc<Self>, claimed: ClaimedDiary) {
        let manager = self.clone();
        tokio::spawn(async move {
            let Ok(_permit) = manager.reflection_slots.acquire().await else {
                return;
            };
            let _ = manager
                .app
                .emit("diary-generation-started", &claimed.job.kind);
            let result = manager
                .generate_desktop_reflection(&claimed.job)
                .await
                .and_then(|diary| manager.finish_desktop_reflection(&claimed, diary));
            if let Err(error) = result {
                manager.reflection_failed(claimed, error);
            }
        });
    }

    fn reflection_failed(&self, mut claimed: ClaimedDiary, error: String) {
        let _ = self.storage.append_event(&json!({
            "at": now_rfc3339(),
            "type": "diary_generation_failed",
            "kind": claimed.job.kind,
        }));
        let mut contexts = self
            .retry_context
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        contexts.insert(
            claimed.job.id.clone(),
            std::mem::take(&mut claimed.job.context),
        );
        let _ = self.storage.release_memory(&claimed.job.id);
        drop(claimed);
        let pending_count = self.storage.pending_count().unwrap_or(contexts.len());
        let _ = self.app.emit(
            "diary-generation-failed",
            DiaryGenerationFailure {
                message: error,
                pending_count,
            },
        );
    }

    async fn generate_desktop_reflection(
        &self,
        job: &ReflectionJob,
    ) -> Result<(String, String, bool), String> {
        let raw = self.run_codex_diary_prompt(job).await?;
        let (title, body, cited) = parse_diary_response(job, &raw)
            .ok_or_else(|| "Codex 返回的日记格式无法解析".to_owned())?;
        Ok((fit_diary_title(job, &title), body, cited))
    }

    async fn run_codex_diary_prompt(&self, job: &ReflectionJob) -> Result<String, String> {
        let _access = self.cli_access.read().await;
        let settings = self.storage.load_settings();
        if settings.local_only {
            return Err("已切换到仅在本机记录，日记已暂停。恢复 Codex 写作后可重试。".into());
        }
        let prompt = diary_prompt(job, &settings.diary_name);
        let (mut command, resolved) =
            resolver::build_exec_command(&settings, self.storage.root()).await?;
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

    fn finish_desktop_reflection(
        &self,
        claimed: &ClaimedDiary,
        diary: (String, String, bool),
    ) -> Result<(), String> {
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
        let entry = self
            .storage
            .finish_diary(claimed, draft, cited)
            .map_err(|e| format!("保存 Codex 日记失败：{e}"))?;
        let _ = self.app.emit("diary-created", entry);
        Ok(())
    }

    fn emit_log(&self, level: impl Into<String>, message: impl Into<String>) {
        let _ = self.app.emit(
            "codex-log",
            CodexLogEvent {
                level: level.into(),
                message: message.into(),
            },
        );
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

fn validate_settings(settings: &AppSettings) -> Result<(), String> {
    if settings.diary_name.encode_utf16().count() > 20
        || settings.diary_name.chars().any(char::is_control)
    {
        return Err("称呼请使用 20 个字符以内的单行文字".into());
    }
    for key in settings.extra_env.keys() {
        if key.trim().is_empty()
            || key.contains('=')
            || key
                .chars()
                .any(|character| matches!(character, '\0' | '\n' | '\r'))
        {
            return Err(format!("无效的环境变量名：{key}"));
        }
    }
    Ok(())
}

fn now_rfc3339() -> String {
    Local::now().to_rfc3339_opts(SecondsFormat::Secs, false)
}
