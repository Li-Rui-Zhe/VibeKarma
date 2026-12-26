use std::{fs, path::Path};

use ts_rs::{Config, TS};

use crate::{codex_window::CodexWindowInfo, models::*};

#[test]
fn ipc_types_match() {
    // Tauri serializes the native window handle as a JSON number.
    let cfg = Config::default().with_large_int("number");
    let declarations = [
        AppUpdateInfo::decl(&cfg),
        AppSettings::decl(&cfg),
        AppSnapshot::decl(&cfg),
        DiaryProgress::decl(&cfg),
        DiaryEntry::decl(&cfg),
        DiaryUpdate::decl(&cfg),
        FeedbackKind::decl(&cfg),
        FeedbackDelivery::decl(&cfg),
        FeedbackRequest::decl(&cfg),
        FeedbackReceipt::decl(&cfg),
        SavedSettings::decl(&cfg),
        CodexWindowInfo::decl(&cfg),
        CodexSource::decl(&cfg),
        CodexCliInfo::decl(&cfg),
        CliUpdateStatus::decl(&cfg),
        CodexCliUpdateInfo::decl(&cfg),
        CodexCliUpdateResult::decl(&cfg),
        CodexLogEvent::decl(&cfg),
    ];
    let mut output = String::from("// Generated from Rust IPC models. See docs/DEVELOPMENT.md.\n");
    for declaration in declarations {
        output.push_str(&format!("\nexport {declaration}\n"));
    }
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/ipc.generated.ts");
    if std::env::var("UPDATE_IPC_TYPES").as_deref() == Ok("1") {
        fs::write(&path, &output).unwrap();
    }
    let existing = fs::read_to_string(path).unwrap_or_default();
    assert_eq!(
        existing.replace("\r\n", "\n"),
        output,
        "IPC types changed. Regenerate src/ipc.generated.ts as documented in docs/DEVELOPMENT.md"
    );
}
