use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum CodexSource {
    UserConfigured,
    ExternalCli,
    DesktopBundled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum CliUpdateStatus {
    Unavailable,
    CheckFailed,
    UpToDate,
    Available,
    UnknownVersion,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum FeedbackDelivery {
    Local,
    Silent,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    // Honor the opt-out saved by older versions until the user enables diaries.
    pub local_only: bool,
    pub read_chat: bool,
    pub diary_name: String,
    pub local_session: bool,
    pub codex_path: Option<String>,
    pub codex_home: Option<String>,
    pub extra_env: BTreeMap<String, String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            local_only: false,
            read_chat: true,
            diary_name: String::new(),
            local_session: true,
            codex_path: None,
            codex_home: None,
            extra_env: BTreeMap::new(),
        }
    }
}

impl AppSettings {
    pub fn reads_chat(&self) -> bool {
        !self.local_only && self.read_chat
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub settings: AppSettings,
    pub diaries: Vec<DiaryEntry>,
    pub data_dir: String,
    #[serde(flatten)]
    pub progress: DiaryProgress,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FeedbackRequest {
    pub kind: FeedbackKind,
    pub reason: String,
    #[serde(default)]
    pub local_only: bool,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SavedSettings {
    pub settings: AppSettings,
    pub cli: Option<CodexCliInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CodexCliInfo {
    pub available: bool,
    pub source: Option<CodexSource>,
    pub path: Option<String>,
    pub version: Option<String>,
    pub update_help: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CodexCliUpdateInfo {
    pub path: Option<String>,
    pub current_version: Option<String>,
    pub latest_version: Option<String>,
    pub status: CliUpdateStatus,
    pub can_update: bool,
    pub method: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CodexCliUpdateResult {
    pub cli: CodexCliInfo,
    pub retried_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum FeedbackKind {
    Reward,
    Correction,
}

impl FeedbackKind {
    pub fn diary_label(self) -> &'static str {
        match self {
            Self::Reward => "奖励",
            Self::Correction => "挨打",
        }
    }

    pub fn event_name(self) -> &'static str {
        match self {
            Self::Reward => "reward",
            Self::Correction => "correction",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FeedbackReceipt {
    pub delivery: FeedbackDelivery,
    pub thread_id: String,
    pub turn_id: Option<String>,
    pub diary_queued: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diary: Option<DiaryEntry>,
    #[serde(default)]
    pub context_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DiaryEntry {
    #[serde(default)]
    pub memory_id: Option<String>,
    pub id: String,
    pub created_at: String,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub reason: Option<String>,
    pub path: String,
    pub thread_id: Option<String>,
    pub turn_id: Option<String>,
    pub generated_by_codex: bool,
}

#[derive(Debug, Clone)]
pub struct DiaryDraft {
    pub created_at: String,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub reason: Option<String>,
    pub thread_id: Option<String>,
    pub turn_id: Option<String>,
    pub generated_by_codex: bool,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CodexLogEvent {
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DiaryProgress {
    pub active_diary_count: usize,
    pub failed_diary_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DiaryUpdate {
    pub progress: DiaryProgress,
    pub diary: Option<DiaryEntry>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AppUpdateInfo {
    pub version: String,
    pub notes: String,
}
