use rusqlite::{Connection, Row, TransactionBehavior};

use super::Storage;
use crate::diary::{Memory, RecentEvent, ReflectionJob};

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
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS diary_events (
            seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, at TEXT NOT NULL,
            kind TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
            reserved TEXT, cited TEXT
        );
        CREATE INDEX IF NOT EXISTS diary_events_active ON diary_events(active,seq);
        CREATE UNIQUE INDEX IF NOT EXISTS diary_reservations ON diary_events(reserved);
        INSERT OR IGNORE INTO diary_events(id,at,kind)
          SELECT id,created_at,kind FROM diaries WHERE generated_by_codex=1 ORDER BY created_at,rowid;
        INSERT OR IGNORE INTO diary_events(id,at,kind)
          SELECT id,json_extract(payload,'$.created_at'),json_extract(payload,'$.kind')
          FROM pending_diaries WHERE json_valid(payload) ORDER BY rowid;",
    )?;
    if tx
        .prepare("SELECT 1 FROM sqlite_master WHERE name='diary_memory'")?
        .exists([])?
    {
        return tx.commit();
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
    db.execute(
        "INSERT OR IGNORE INTO diary_events(id,at,kind)
         SELECT id,created_at,kind FROM diaries WHERE id=?1 AND generated_by_codex=1",
        [id],
    )?;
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

// History follows the order of gestures, never the completion order of CLI processes.
pub(super) fn remember(db: &Connection, job: &mut ReflectionJob) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO diary_events(id,at,kind) VALUES (?1,?2,?3)",
        (&job.id, &job.created_at, &job.kind),
    )?;
    let mut previous = db.prepare(
        "SELECT substr(replace(e.at,'T',' '),1,16), e.kind,
                coalesce(d.reason, json_extract(p.payload,'$.reason'))
         FROM diary_events e LEFT JOIN diaries d USING(id) LEFT JOIN pending_diaries p USING(id)
         WHERE e.active=1 AND e.id<>?1
         AND julianday(e.at) BETWEEN julianday(?2)-1 AND julianday(?2)
         ORDER BY e.seq DESC LIMIT 3",
    )?;
    job.recent_events = previous
        .query_map((&job.id, &job.created_at), |r| {
            Ok(RecentEvent {
                at: r.get(0)?,
                kind: r.get(1)?,
                reason: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    job.recent_events.reverse();
    recall(db, job)
}

// A shared topic alone is weak evidence. Require the same concrete object when
// one is named, and never infer an incident from a generated joke.
const OBJECTS: &[(&str, &[&str])] = &[
    ("标点", &["标点", "逗号", "句号", "顿号"]),
    ("撤销", &["撤销", "撤回"]),
    ("保存", &["保存", "存盘"]),
    ("登录", &["登录", "登陆"]),
    ("搜索", &["搜索", "搜寻"]),
    ("标题", &["标题"]),
    ("颜色", &["颜色", "配色"]),
    ("字号", &["字号", "字体大小"]),
    (
        "漏测",
        &[
            "没跑测试",
            "没测试",
            "没有测试",
            "没跑单测",
            "没验证",
            "跑过测试",
            "补了测试",
        ],
    ),
    (
        "越界",
        &[
            "乱改文件",
            "多改了文件",
            "擅自重构",
            "改了别的文件",
            "擅自修改",
            "只改了那一行",
        ],
    ),
    ("测试", &["测试", "单测"]),
    ("重构", &["重构", "重写"]),
    ("篇幅", &["啰嗦", "废话", "简洁", "话太多"]),
];

fn object(text: &str) -> Option<&'static str> {
    OBJECTS
        .iter()
        .find_map(|(key, aliases)| aliases.iter().any(|a| text.contains(a)).then_some(*key))
}

fn related(now: &str, old: &str) -> bool {
    if [now, old]
        .iter()
        .any(|s| s.contains(['?', '？']) || s.contains("难道"))
    {
        return false;
    }
    match (object(now), object(old)) {
        (Some(a), Some(b)) if a == b => {
            if matches!(a, "重构" | "测试") {
                let overlap = cues(now);
                return cues(old).iter().any(|w| w != a && overlap.contains(w));
            }
            true
        }
        (None, None) => {
            let words = cues(now);
            let mut common = cues(old);
            common.sort();
            common.dedup();
            common.iter().filter(|w| words.contains(w)).count() >= 3
        }
        _ => false,
    }
}

pub(super) fn retry(db: &Connection, job: &mut ReflectionJob) -> rusqlite::Result<()> {
    let active: bool = db.query_row(
        "SELECT active FROM diary_events WHERE id=?1",
        [&job.id],
        |r| r.get(0),
    )?;
    if active {
        db.execute(
            "UPDATE diary_events SET reserved=NULL WHERE id=?1",
            [&job.id],
        )?;
        recall(db, job)?;
    }
    Ok(())
}

fn recall(db: &Connection, job: &mut ReflectionJob) -> rusqlite::Result<()> {
    let mut recent = db.prepare(
        "SELECT substr(at,1,10), title, substr(body,1,380) FROM diary_events JOIN diaries USING(id)
         WHERE active=1 AND seq < (SELECT seq FROM diary_events WHERE id=?1)
         ORDER BY seq DESC LIMIT 3",
    )?;
    job.recent = recent
        .query_map([&job.id], memory)?
        .collect::<Result<_, _>>()?;
    job.callback = None;
    job.callback_id = None;
    let Some(reason) = job.reason.as_deref() else {
        return Ok(());
    };
    let mut terms = cues(reason);
    if let Some(key) = object(reason) {
        if let Some((_, aliases)) = OBJECTS.iter().find(|(name, _)| *name == key) {
            for alias in *aliases {
                terms.splice(0..0, cues(alias));
            }
        }
    }
    terms.truncate(32);
    terms.sort_unstable();
    terms.dedup();
    if terms.is_empty() {
        return Ok(());
    }
    let query = terms
        .iter()
        .map(|w| format!("subject:\"{w}\""))
        .collect::<Vec<_>>()
        .join(" OR ");
    let mut candidates = db.prepare(
        "SELECT substr(e.at,1,10), e.kind, d.reason, e.id,
           EXISTS(SELECT 1 FROM diary_events WHERE reserved=e.id)
           OR e.id IN (SELECT coalesce(cited,'') FROM diary_events JOIN diaries USING(id)
                       WHERE active=1 ORDER BY seq DESC LIMIT 3)
         FROM diary_memory m JOIN diary_events e ON e.id=m.id JOIN diaries d ON d.id=e.id
         WHERE diary_memory MATCH ?1 AND e.active=1 AND d.reason IS NOT NULL
           AND e.seq < (SELECT seq FROM diary_events WHERE id=?2)
         ORDER BY e.seq DESC LIMIT 64",
    )?;
    let mut rows = candidates.query((&query, &job.id))?;
    while let Some(row) = rows.next()? {
        let mut old = memory(row)?;
        if !related(reason, &old.excerpt) {
            continue;
        }
        // A newer success closes this thread. Never dig past it for an old mistake.
        if old.title == "奖励日记" || row.get::<_, bool>(4)? {
            break;
        }
        old.excerpt = old.excerpt.chars().take(380).collect();
        job.callback = Some(old);
        job.callback_id = Some(row.get(3)?);
        break;
    }
    db.execute(
        "UPDATE diary_events SET reserved=?1 WHERE id=?2",
        (&job.callback_id, &job.id),
    )?;
    Ok(())
}

impl Storage {
    pub fn release_memory(&self, id: &str) -> Result<(), String> {
        self.open_database()?
            .execute("UPDATE diary_events SET reserved=NULL WHERE id=?1", [id])
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    pub fn forget_memory(&self) -> Result<(), String> {
        let mut db = self.open_database()?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        // Keep tombstones so imports and late completions cannot revive this history.
        tx.execute_batch(
            "UPDATE diary_events SET active=0, reserved=NULL WHERE active=1;
             UPDATE pending_diaries SET payload=json_set(payload,'$.recent',json('[]'),
                 '$.callback',NULL,'$.callback_id',NULL,'$.recent_events',json('[]'),'$.mood','');",
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{DiaryDraft, FeedbackKind, FeedbackRequest};

    #[test]
    fn synonyms_need_a_shared_subject_and_questions_are_ambiguous() {
        assert!(related("又没跑单测", "没跑测试就说好了"));
        assert!(related("回答简洁", "回复太啰嗦"));
        assert!(!related("登录测试没跑", "保存测试没跑"));
        assert!(!related("又改了逗号？", "标点改错"));
        assert!(!related("不错", "上次修好了"));
    }

    #[test]
    fn rebuilds_old_history_and_only_recalls_explicit_ai_feedback() {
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
                    reason: (day == 0).then(|| "撤销按钮按了没反应".into()),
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
        let job = ReflectionJob::new(&feedback, "2026-12-18".into(), String::new());
        store
            .open_database()
            .unwrap()
            .execute("DROP TABLE diary_memory", [])
            .unwrap();
        let reopened = Storage::new(root.clone()).unwrap();
        let claimed = reopened.enqueue(job).unwrap();
        let job = &claimed.job;
        assert_eq!(job.recent.len(), 3);
        assert_eq!(job.recent[0].excerpt, "颜色");
        assert_eq!(job.callback.as_ref().unwrap().date, "2026-10-01");
        assert!(!crate::diary::diary_prompt(job, "").contains("本机秘密"));
        assert_eq!(job.callback.as_ref().unwrap().excerpt, "撤销按钮按了没反应");
        assert!(!related("按钮颜色偏暗", "撤销按钮按了没反应"));
        drop(claimed);
        std::fs::remove_dir_all(root).unwrap();
    }

    fn enqueue(
        store: &Storage,
        time: &str,
        kind: FeedbackKind,
        reason: &str,
    ) -> super::super::ClaimedDiary {
        let feedback = FeedbackRequest {
            kind,
            reason: reason.into(),
            local_only: false,
        };
        store
            .enqueue(ReflectionJob::new(&feedback, time.into(), String::new()))
            .unwrap()
    }

    fn finish(
        store: &Storage,
        claimed: &super::super::ClaimedDiary,
        cited: bool,
    ) -> crate::models::DiaryEntry {
        let job = &claimed.job;
        store
            .finish_diary(
                claimed,
                DiaryDraft {
                    created_at: job.created_at.clone(),
                    kind: job.kind.clone(),
                    title: "今天的事".into(),
                    body: "我假装没看见。".into(),
                    generated_by_codex: true,
                    reason: job.reason.clone(),
                    thread_id: None,
                    turn_id: None,
                },
                cited,
            )
            .unwrap()
    }

    #[test]
    fn history_uses_event_order_and_decays_even_when_jobs_finish_backwards() {
        use FeedbackKind::*;
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let store = Storage::new(root.clone()).unwrap();
        let a = enqueue(&store, "2026-12-01T08:00:00Z", Correction, "第一次");
        let b = enqueue(&store, "2026-12-01T08:01:00Z", Correction, "");
        assert_eq!(b.job.recent_events[0].reason.as_deref(), Some("第一次"));
        finish(&store, &b, false);
        finish(&store, &a, false);
        let c = enqueue(&store, "2026-12-01T08:02:00Z", Reward, "");
        assert_eq!(c.job.recent_events.len(), 2);
        let d = enqueue(&store, "2026-12-01T08:03:00Z", Correction, "");
        assert_eq!(d.job.recent_events.len(), 3);
        assert_eq!(d.job.recent_events[0].at, "2026-12-01 08:00");
        assert_eq!(d.job.recent_events[2].kind, "奖励日记");
        let prompt = crate::diary::diary_prompt(&d.job, "");
        assert!(prompt.contains("【最近的经历】"));
        assert!(prompt.contains("第一次"));
        assert!(!prompt.contains("08:03"));
        let e = enqueue(&store, "2026-12-03T08:03:00Z", Correction, "");
        assert_eq!(e.job.recent_events, a.job.recent_events);
        drop((a, b, c, d, e));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn callbacks_are_reserved_and_retries_do_not_duplicate_events() {
        use FeedbackKind::*;
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let store = Storage::new(root.clone()).unwrap();
        let a = enqueue(&store, "2026-12-01", Correction, "改标题时多动了标点");
        let first = finish(&store, &a, false);
        let b = enqueue(&store, "2026-12-02", Reward, "这回没碰逗号");
        assert_eq!(b.job.callback_id.as_ref(), Some(&first.id));
        let c = enqueue(&store, "2026-12-02", Reward, "没乱改标点");
        assert!(c.job.callback.is_none());
        let events = b.job.recent_events.clone();
        store.release_memory(&b.job.id).unwrap();
        drop(b);
        let retry = store.claim_pending().unwrap().pop().unwrap();
        assert_eq!(retry.job.recent_events, events);
        let entry = finish(&store, &retry, true);
        assert_eq!(entry.memory_id.as_ref(), Some(&first.id));
        assert_eq!(store.list_diaries().unwrap()[0].memory_id, entry.memory_id);
        let next = enqueue(&store, "2026-12-03", Correction, "逗号改错了");
        assert!(next.job.callback.is_none());
        drop((a, c, retry, next));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn forgetting_survives_restarts_pending_retries_and_late_completions() {
        use FeedbackKind::*;
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let store = Storage::new(root.clone()).unwrap();
        let a = enqueue(&store, "2026-12-01", Correction, "多改了标点");
        finish(&store, &a, false);
        let late = enqueue(&store, "2026-12-01", Correction, "又改了标点");
        assert!(late.job.callback.is_some());
        drop(enqueue(&store, "2026-12-01", Correction, "又改了标点"));
        store.forget_memory().unwrap();
        assert!(finish(&store, &late, true).memory_id.is_none());
        let store = Storage::new(root.clone()).unwrap();
        let retry = store.claim_pending().unwrap().pop().unwrap();
        assert!(retry.job.recent.is_empty() && retry.job.recent_events.is_empty());
        finish(&store, &retry, false);
        assert_eq!(store.list_diaries().unwrap().len(), 3);
        let fresh = enqueue(&store, "2026-12-01", Reward, "这次没动标点");
        assert!(fresh.job.callback.is_none() && fresh.job.recent.is_empty());
        assert!(fresh.job.recent_events.is_empty());
        drop((a, late, retry, fresh));
        std::fs::remove_dir_all(root).unwrap();
    }
}
