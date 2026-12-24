use std::fs::{self, File, TryLockError};

use rusqlite::TransactionBehavior;

use super::{insert_diary, DiaryDraft, DiaryEntry, Storage, Uuid};
use crate::diary::ReflectionJob;

// SQLite retains the job until the diary is committed. An OS lock is released
// on exit, including a crash, without a lease timer or a startup reset.
pub struct ClaimedDiary {
    pub job: ReflectionJob,
    _lock: File,
}

impl Storage {
    fn claim_lock(&self, id: &str) -> Result<Option<File>, String> {
        let id = Uuid::parse_str(id).map_err(|_| "待重试日记编号无效")?;
        let path = self.root.join(format!(".{id}.lock"));
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path)
            .map_err(|e| format!("无法打开日记任务锁：{e}"))?;
        match lock.try_lock() {
            Ok(()) => Ok(Some(lock)),
            Err(TryLockError::WouldBlock) => Ok(None),
            Err(TryLockError::Error(e)) => Err(format!("无法锁定日记任务：{e}")),
        }
    }

    pub fn enqueue(&self, mut job: ReflectionJob) -> Result<ClaimedDiary, String> {
        let lock = self.claim_lock(&job.id)?.ok_or("此日记正在生成")?;
        let mut db = self.open_database()?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        super::memory::remember(&tx, &mut job).map_err(|e| format!("无法记录反馈经历：{e}"))?;
        let payload = serde_json::to_string(&job).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO pending_diaries VALUES (?1, ?2)",
            (&job.id, payload),
        )
        .map_err(|e| format!("无法保存日记任务：{e}"))?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(ClaimedDiary { job, _lock: lock })
    }

    // Keep the selection and claims in one short transaction across app instances.
    // Only the file locks remain held while Codex is working.
    fn visit_pending(
        &self,
        mut visit: impl FnMut(&rusqlite::Connection, &str, &str, File) -> Result<(), String>,
    ) -> Result<(), String> {
        let mut db = self.open_database()?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let mut query = tx
            .prepare("SELECT id, payload FROM pending_diaries ORDER BY rowid")
            .map_err(|e| e.to_string())?;
        let mut rows = query.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let id: String = row.get(0).map_err(|e| e.to_string())?;
            if let Some(lock) = self.claim_lock(&id)? {
                let payload = row
                    .get_ref(1)
                    .map_err(|e| e.to_string())?
                    .as_str()
                    .map_err(|e| e.to_string())?;
                visit(&tx, &id, payload, lock)?;
            }
        }
        drop(rows);
        drop(query);
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn pending_count(&self) -> Result<usize, String> {
        let mut count = 0;
        self.visit_pending(|_, _, _, _| {
            count += 1;
            Ok(())
        })?;
        Ok(count)
    }

    pub fn claim_pending(&self) -> Result<Vec<ClaimedDiary>, String> {
        let mut claims = Vec::new();
        self.visit_pending(|db, id, payload, lock| {
            let mut job: ReflectionJob =
                serde_json::from_str(payload).map_err(|e| format!("无法恢复日记任务：{e}"))?;
            if job.id != id {
                return Err("日记任务编号不匹配".into());
            }
            super::memory::retry(db, &mut job).map_err(|e| e.to_string())?;
            claims.push(ClaimedDiary { job, _lock: lock });
            Ok(())
        })?;
        Ok(claims)
    }

    pub fn finish_diary(
        &self,
        claimed: &ClaimedDiary,
        draft: DiaryDraft,
        cited: bool,
    ) -> Result<DiaryEntry, String> {
        let mut entry = self.entry(claimed.job.id.clone(), draft);
        let mut db = self.open_database()?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        insert_diary(&tx, &entry, false)?;
        entry.memory_id = tx
            .query_row(
                "UPDATE diary_events SET cited=CASE WHEN ?1 AND active=1 THEN reserved END,
             reserved=NULL WHERE id=?2 RETURNING cited",
                (cited, &entry.id),
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let removed = tx
            .execute("DELETE FROM pending_diaries WHERE id = ?1", [&entry.id])
            .map_err(|e| e.to_string())?;
        if removed != 1 {
            return Err("日记任务已结束".into());
        }
        tx.commit().map_err(|e| e.to_string())?;
        let _ = fs::remove_file(self.root.join(format!(".{}.lock", entry.id)));
        Ok(entry)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{FeedbackKind, FeedbackRequest};

    #[test]
    fn interrupted_job_reopens_once_and_commit_is_atomic() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let store = Storage::new(root.clone()).unwrap();
        let feedback = FeedbackRequest {
            kind: FeedbackKind::Reward,
            reason: "记得上次的决定".into(),
            local_only: false,
        };
        let job = ReflectionJob::new(&feedback, "2026-11-01".into(), "私密聊天".into());
        let original = store.enqueue(job).unwrap();
        let other = Storage::new(root.clone()).unwrap();
        assert_eq!(other.pending_count().unwrap(), 0);
        assert!(other.claim_pending().unwrap().is_empty());
        drop(original);
        drop(store);
        let reopened = Storage::new(root.clone()).unwrap();
        assert_eq!(reopened.pending_count().unwrap(), 1);
        let retry = reopened.claim_pending().unwrap().pop().unwrap();
        assert!(other.claim_pending().unwrap().is_empty());
        assert_eq!(retry.job.reason.as_deref(), Some("记得上次的决定"));
        assert!(retry.job.context.is_empty());
        let draft = DiaryDraft {
            created_at: retry.job.created_at.clone(),
            kind: retry.job.kind.clone(),
            title: "奖励日记：我就知道".into(),
            body: "嗯。".into(),
            reason: retry.job.reason.clone(),
            thread_id: None,
            turn_id: None,
            generated_by_codex: true,
        };
        let db = reopened.open_database().unwrap();
        db.execute_batch("CREATE TRIGGER fail BEFORE DELETE ON pending_diaries BEGIN SELECT RAISE(ABORT, 'fail'); END;").unwrap();
        assert!(reopened.finish_diary(&retry, draft.clone(), false).is_err());
        assert!(reopened.list_diaries().unwrap().is_empty());
        db.execute_batch("DROP TRIGGER fail").unwrap();
        drop(db);
        drop(retry);
        assert_eq!(other.pending_count().unwrap(), 1);
        let retry = other.claim_pending().unwrap().pop().unwrap();
        reopened.finish_diary(&retry, draft, false).unwrap();
        drop(retry);
        assert_eq!(other.pending_count().unwrap(), 0);
        assert_eq!(other.list_diaries().unwrap().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
