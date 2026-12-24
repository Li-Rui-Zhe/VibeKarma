use std::{fs, path::Path};

use rusqlite::{Connection, OpenFlags, TransactionBehavior};

use super::{
    atomic_write, insert_diary, AppSettings, DiaryEntry, Storage, DATABASE_FILE, LEGACY_DIARY_INDEX,
};

impl Storage {
    pub(super) fn import_windows_data(&self, legacy: &Path) -> Result<(), String> {
        let marker = self.root.join(".imported-windows-data");
        if marker.exists() || !legacy.is_dir() || legacy == self.root {
            return Ok(());
        }
        let mut db = self.open_database()?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        if marker.exists() {
            return Ok(());
        }
        // A shared drive must never choose an executable or inject environment
        // variables into a process running under the current Windows account.
        if !self.root.join("settings.json").exists() {
            if let Some(bytes) = read_optional(&legacy.join("settings.json"))? {
                let previous: AppSettings =
                    serde_json::from_slice(&bytes).map_err(|e| format!("原设置格式异常：{e}"))?;
                self.save_settings(&AppSettings {
                    local_only: previous.local_only,
                    read_chat: previous.read_chat,
                    diary_name: previous.diary_name,
                    local_session: previous.local_session,
                    ..Default::default()
                })?;
            }
        }
        let old_db = legacy.join(DATABASE_FILE);
        if old_db.try_exists().map_err(|e| e.to_string())? {
            let source = Connection::open_with_flags(old_db, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(|e| format!("无法读取原日记数据库：{e}"))?;
            for diary in self.read_entries(&source)? {
                insert_diary(&tx, &diary, true)?;
            }
        }
        if let Some(index) = read_optional(&legacy.join(LEGACY_DIARY_INDEX))? {
            let entries: Vec<DiaryEntry> =
                serde_json::from_slice(&index).map_err(|e| format!("无法读取旧日记索引：{e}"))?;
            for entry in entries {
                insert_diary(&tx, &entry, true)?;
            }
        }
        let events = legacy.join("events");
        if events.is_dir() {
            for file in fs::read_dir(events).map_err(|e| e.to_string())? {
                let file = file.map_err(|e| e.to_string())?;
                if file.path().extension().is_some_and(|ext| ext == "jsonl")
                    && file.file_type().map_err(|e| e.to_string())?.is_file()
                {
                    let target = self.root.join("events/legacy").join(file.file_name());
                    atomic_write(&target, &fs::read(file.path()).map_err(|e| e.to_string())?)?;
                }
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        atomic_write(&marker, b"1")
    }
}

fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(path) {
        Ok(data) => Ok(Some(data)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("无法读取原数据文件：{error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::DiaryDraft;

    #[test]
    fn migration_merges_once_and_preserves_user_files() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let legacy = Storage::new(root.join("old")).unwrap();
        let current = Storage::new(root.join("new")).unwrap();
        let draft = DiaryDraft {
            title: "挨打日记：顺手".into(),
            kind: "挨打日记".into(),
            created_at: "2026-10-01".into(),
            body: "我只说了顺手两个字。".into(),
            reason: None,
            thread_id: None,
            turn_id: None,
            generated_by_codex: true,
        };
        legacy.write_diary(draft.clone()).unwrap();
        current.write_diary(draft).unwrap();
        legacy
            .save_settings(&AppSettings {
                local_only: true,
                read_chat: false,
                diary_name: "老板".into(),
                local_session: false,
                codex_path: Some(r"D:\untrusted.cmd".into()),
                codex_home: Some(r"D:\shared".into()),
                extra_env: [("PATH".into(), "shared".into())].into(),
            })
            .unwrap();
        fs::write(legacy.root.join("events/old.jsonl"), "{}").unwrap();
        current.import_windows_data(&legacy.root).unwrap();
        let imported = current.load_settings();
        assert!(imported.local_only);
        assert!(!imported.read_chat);
        assert!(!imported.local_session);
        assert_eq!(imported.diary_name, "老板");
        assert!(imported.codex_path.is_none());
        assert!(imported.codex_home.is_none());
        assert!(imported.extra_env.is_empty());
        assert!(current.root.join("events/legacy/old.jsonl").exists());
        current.save_settings(&AppSettings::default()).unwrap();
        fs::remove_file(current.root.join(".imported-windows-data")).unwrap();
        current.import_windows_data(&legacy.root).unwrap();
        assert!(!current.load_settings().local_only);
        assert_eq!(current.list_diaries().unwrap().len(), 2);
        assert_eq!(legacy.list_diaries().unwrap().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
