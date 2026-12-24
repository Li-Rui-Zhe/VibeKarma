use std::sync::{Arc, Mutex, MutexGuard};

use tauri::{ipc::Channel, AppHandle, Emitter};
use tokio::sync::{RwLock, Semaphore};

use crate::{
    models::{
        AppSettings, AppSnapshot, CodexCliInfo, CodexCliUpdateInfo, CodexCliUpdateResult,
        CodexLogEvent, DiaryUpdate, SavedSettings,
    },
    storage::Storage,
};

mod diagnostics;
#[cfg(target_os = "macos")]
mod macos;
mod reflection;
mod resolver;
mod updater;
#[cfg(target_os = "windows")]
mod windows;

pub struct CodexManager {
    app: AppHandle,
    storage: Arc<Storage>,
    reflection_slots: Semaphore,
    reflections: Mutex<reflection::ReflectionState>,
    cli_updater: updater::CliUpdater,
    cli_access: RwLock<()>,
}

impl CodexManager {
    pub fn new(app: AppHandle, storage: Arc<Storage>) -> Self {
        Self {
            app,
            storage,
            reflection_slots: Semaphore::new(2),
            reflections: Mutex::default(),
            cli_updater: updater::CliUpdater::default(),
            cli_access: RwLock::new(()),
        }
    }

    fn reflections(&self) -> MutexGuard<'_, reflection::ReflectionState> {
        self.reflections
            .lock()
            .unwrap_or_else(|err| err.into_inner())
    }

    pub fn app_snapshot(&self, on_diary: Channel<DiaryUpdate>) -> Result<AppSnapshot, String> {
        self.reflections().subscribe(&self.storage, on_diary)
    }

    pub async fn save_settings(
        self: &Arc<Self>,
        settings: AppSettings,
        on_update: Option<Channel<CodexCliUpdateInfo>>,
    ) -> Result<SavedSettings, String> {
        let _access = self.cli_access.read().await;
        validate_settings(&settings)?;
        let path_changed = self.storage.load_settings().codex_path != settings.codex_path;
        let resolution = if path_changed || on_update.is_some() {
            let result = resolver::resolve(&settings).await;
            if path_changed
                && settings
                    .codex_path
                    .as_deref()
                    .is_some_and(|path| !path.trim().is_empty())
            {
                result.as_ref().map_err(Clone::clone)?;
            }
            Some(result)
        } else {
            None
        };
        self.storage.save_settings(&settings)?;
        if !settings.reads_chat() {
            self.reflections().clear_chat();
        }
        let cli = resolution.map(|result| self.report_cli(result, on_update, false));
        Ok(SavedSettings { settings, cli })
    }

    pub async fn codex_cli_info(
        self: &Arc<Self>,
        on_update: Option<Channel<CodexCliUpdateInfo>>,
        force: bool,
    ) -> CodexCliInfo {
        let _access = self.cli_access.read().await;
        let result = resolver::resolve(&self.storage.load_settings()).await;
        self.report_cli(result, on_update, force)
    }

    // Return local availability immediately. The network check uses exactly
    // the same executable and version without holding the CLI process lock.
    fn report_cli(
        self: &Arc<Self>,
        result: Result<resolver::ResolvedCodex, String>,
        on_update: Option<Channel<CodexCliUpdateInfo>>,
        force: bool,
    ) -> CodexCliInfo {
        if let Some(channel) = on_update {
            let manager = self.clone();
            let resolution = result.clone();
            tokio::spawn(async move {
                let info = manager.cli_updater.check(resolution, force).await;
                let _ = channel.send(info);
            });
        }
        resolver::cli_info(result)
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

    pub fn chat_settings(&self) -> AppSettings {
        self.storage.load_settings()
    }

    pub fn forget_diary_memory(&self) -> Result<(), String> {
        self.storage.forget_memory()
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
