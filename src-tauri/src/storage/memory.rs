use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};

use super::Storage;
use crate::diary::{Memory, ReflectionJob};

// SQLite's default tokenizer treats a whole Chinese sentence as one word.
// Index adjacent characters and whole Latin words, without a second model.
fn cues(text: &str) -> Vec<String> {
    const COMMON: &[&str] = &[
        "日记",
        "今天",
        "这次",
        "刚才",
        "一个",
        "改了",
        "这回",
        "用户",
        "奖励",
        "挨打",
        "自己",
        "可以",
        "还是",
        "没有",
        "就是",
        "这个",
        "codex",
        "vibekarma",
    ];
    let mut words: Vec<_> = text
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| word.len() >= 3)
        .map(str::to_ascii_lowercase)
        .collect();
    let mut previous = None;
    for c in text.chars() {
        if ('\u{3400}'..='\u{9fff}').contains(&c) {
            if let Some(first) = previous {
                words.push(format!("{first}{c}"));
            }
            previous = Some(c);
        } else {
            previous = None;
        }
    }
    words.retain(|word| !COMMON.contains(&word.as_str()));
    words
}

pub(super) fn initialize(db: &mut Connection) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if tx
        .prepare("SELECT 1 FROM sqlite_master WHERE name='diary_memory'")?
        .exists([])?
    {
        return Ok(());
    }
    tx.execute_batch("CREATE VIRTUAL TABLE diary_memory USING fts5(id UNINDEXED, subject, body);")?;
    {
        let mut statement =
            tx.prepare("SELECT id, title, reason, body FROM diaries WHERE generated_by_codex = 1")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let (id, title, reason, body): (String, String, Option<String>, String) =
                row.try_into()?;
            index(&tx, &id, &title, reason.as_deref(), &body)?;
        }
    }
    tx.commit()
}

pub(super) fn index(
    db: &Connection,
    id: &str,
    title: &str,
    reason: Option<&str>,
    body: &str,
) -> rusqlite::Result<()> {
    let label = title.split_once('：').map_or(title, |(_, label)| label);
    let subject = cues(&format!("{label} {}", reason.unwrap_or_default())).join(" ");
    let words = cues(&body.chars().take(380).collect::<String>()).join(" ");
    db.execute(
        "INSERT INTO diary_memory VALUES (?1, ?2, ?3)",
        (id, subject, words),
    )
    .map(|_| ())
}

fn memory(row: &Row<'_>) -> rusqlite::Result<Memory> {
    Ok(Memory {
        date: row.get(0)?,
        title: row.get(1)?,
        excerpt: row.get(2)?,
    })
}

impl Storage {
    pub fn recall(&self, job: &mut ReflectionJob) -> Result<(), String> {
        recall(&self.open_database()?, job).map_err(|e| format!("无法检索旧日记：{e}"))
    }
}

fn recall(db: &Connection, job: &mut ReflectionJob) -> rusqlite::Result<()> {
    let tx = db.unchecked_transaction()?;
    let mut recent = tx.prepare(
        "SELECT substr(created_at,1,10), title, substr(body,1,380) FROM diaries
             WHERE generated_by_codex = 1 ORDER BY created_at DESC, rowid DESC LIMIT 3",
    )?;
    job.recent = recent.query_map([], memory)?.collect::<Result<_, _>>()?;
    job.callback = None;
    if job.recent.len() < 3 {
        return Ok(());
    }
    let mut terms = cues(job.reason.as_deref().unwrap_or_default());
    if terms.is_empty() {
        let start = job
            .context
            .char_indices()
            .rev()
            .nth(159)
            .map_or(0, |(pos, _)| pos);
        terms = cues(&job.context[start..]);
        terms.reverse();
    }
    terms.truncate(32);
    terms.sort_unstable();
    terms.dedup();
    if terms.is_empty() {
        return Ok(());
    }
    let query = terms
        .iter()
        .map(|word| format!("\"{word}\""))
        .collect::<Vec<_>>()
        .join(" OR ");
    let candidate = tx
        .query_row(
            "SELECT substr(d.created_at,1,10), d.title, substr(d.body,1,380), diary_memory.subject
             FROM diary_memory JOIN diaries d ON d.id = diary_memory.id
             WHERE diary_memory MATCH ?1 AND d.generated_by_codex = 1
               AND d.id NOT IN (SELECT id FROM diaries WHERE generated_by_codex = 1
                                ORDER BY created_at DESC, rowid DESC LIMIT 3)
             ORDER BY bm25(diary_memory, 0, 5, 1), d.created_at DESC LIMIT 1",
            [query],
            |row| Ok((memory(row)?, row.get::<_, String>(3)?)),
        )
        .optional()?;
    // One Chinese pair can be the topic ("逗号") in a title or feedback.
    // Require more overlap if it only appeared in the body of a diary.
    job.callback = candidate.and_then(|(old, subject)| {
        let excerpt = format!("{subject} {}", old.excerpt).to_ascii_lowercase();
        let mut matches = terms.iter().filter(|term| excerpt.contains(term.as_str()));
        let first = matches.next()?;
        (terms.len() == 1
            || first.is_ascii()
            || subject.contains(first)
            || matches.next().is_some())
        .then_some(old)
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{DiaryDraft, FeedbackKind, FeedbackRequest};

    #[test]
    fn rebuilds_old_history_and_only_recalls_related_ai_entries_outside_the_last_three() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let store = Storage::new(root.clone()).unwrap();
        for (day, text) in [
            "我给撤销按钮起了个外号",
            "换行",
            "字号",
            "颜色",
            "撤销按钮是我的本机秘密",
        ]
        .iter()
        .enumerate()
        {
            store
                .write_diary(DiaryDraft {
                    created_at: format!("2026-10-0{}", day + 1),
                    title: "挨打日记".into(),
                    kind: "挨打日记".into(),
                    body: text.to_string(),
                    generated_by_codex: day != 4,
                    reason: (day == 0).then(|| "逗号".into()),
                    thread_id: None,
                    turn_id: None,
                })
                .unwrap();
        }
        let feedback = FeedbackRequest {
            kind: FeedbackKind::Reward,
            reason: "撤销按钮这次终于对了".into(),
            local_only: false,
        };
        let mut job = ReflectionJob::new(&feedback, "2026-12-18".into(), String::new());
        store.recall(&mut job).unwrap();
        assert_eq!(job.callback.as_ref().unwrap().date, "2026-10-01");
        store
            .open_database()
            .unwrap()
            .execute("DROP TABLE diary_memory", [])
            .unwrap();
        let reopened = Storage::new(root.clone()).unwrap();
        reopened.recall(&mut job).unwrap();
        assert_eq!(job.recent.len(), 3);
        assert_eq!(job.recent[0].excerpt, "颜色");
        assert_eq!(job.callback.as_ref().unwrap().date, "2026-10-01");
        assert!(!crate::diary::diary_prompt(&job).contains("本机秘密"));
        job.reason = Some("只改了一个逗号".into());
        reopened.recall(&mut job).unwrap();
        assert_eq!(job.callback.as_ref().unwrap().date, "2026-10-01");
        job.reason = Some("按钮颜色偏暗".into());
        reopened.recall(&mut job).unwrap();
        assert!(job.callback.is_none());
        job.reason = Some("改字号".into());
        reopened.recall(&mut job).unwrap();
        assert!(job.callback.is_none());
        job.reason = None;
        job.context = "再看一遍撤销按钮".into();
        reopened.recall(&mut job).unwrap();
        assert!(job.callback.is_some());
        job.context.clear();
        reopened.recall(&mut job).unwrap();
        assert!(job.callback.is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
