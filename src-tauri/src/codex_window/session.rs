// Read only the uniquely identified local rollout. Never guess by recency.
use std::{
    collections::VecDeque,
    fs::{self, OpenOptions},
    hash::{BuildHasher, RandomState},
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::LazyLock,
    time::Duration,
};

use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use uuid::Uuid;

use super::{context_reader::MAX_CONTEXT_CHARS, SessionRequest};

const SESSION_CHANGED: &str = "互动期间会话已变化或无法确认，本次日记跳过聊天内容。";

// Only a verified submission may open the rollout. A failed read may use the
// same window, but a changed identity must never fall back to another chat.
pub(super) fn resolve(
    request: &SessionRequest,
    identify: impl Fn() -> Option<Session>,
    window: impl FnOnce() -> Result<String, String>,
) -> Result<(String, Option<String>), String> {
    match request {
        SessionRequest::WindowOnly => (),
        SessionRequest::Identify => return Ok((String::new(), identify().map(|s| s.token()))),
        SessionRequest::Detect => {
            if let Some(session) = identify() {
                return Ok((String::new(), Some(session.token())));
            }
        }
        SessionRequest::Verify(expected) => {
            let Some(session) = identify().filter(|s| s.token() == *expected) else {
                return Err(SESSION_CHANGED.into());
            };
            let text = match session.read() {
                Some(text) => text,
                None => window()?,
            };
            if identify().as_ref() != Some(&session) {
                return Err(SESSION_CHANGED.into());
            }
            return Ok((text, None));
        }
    }
    Ok((window()?, None))
}

const TAIL: u64 = 4 * 1024 * 1024;
const MAX_TURNS: usize = 5;

#[derive(PartialEq)]
pub(super) struct Session {
    id: Uuid,
    path: PathBuf,
}

impl Session {
    // Only an opaque, process-local comparison value crosses the webview boundary.
    pub(super) fn token(&self) -> String {
        static STATE: LazyLock<RandomState> = LazyLock::new(RandomState::new);
        format!("{:016x}", STATE.hash_one(self.id))
    }

    pub(super) fn find(title: &str) -> Option<Self> {
        let home = std::env::var_os("CODEX_HOME")
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .or_else(|| std::env::home_dir().map(|s| s.join(".codex")))?;
        lookup(&home.canonicalize().ok()?, title)
    }

    pub(super) fn read(&self) -> Option<String> {
        let mut options = OpenOptions::new();
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::custom_flags(
            &mut options,
            libc::O_NOFOLLOW | libc::O_NONBLOCK,
        );
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::custom_flags(&mut options, 0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
        let file = options.read(true).open(&self.path).ok()?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() {
            return None;
        }
        let mut reader = BufReader::new(file);
        let mut header = Vec::new();
        reader
            .by_ref()
            .take(TAIL)
            .read_until(b'\n', &mut header)
            .ok()?;
        let row: Value = serde_json::from_slice(&header).ok()?;
        if row["type"] != "session_meta"
            || row["payload"]["id"].as_str()? != self.id.to_string()
            || row["payload"]["source"].get("subagent").is_some()
        {
            return None;
        }
        let start = meta.len().saturating_sub(TAIL);
        if start > reader.stream_position().ok()? {
            reader.seek(SeekFrom::Start(start - 1)).ok()?;
            reader.by_ref().take(TAIL).skip_until(b'\n').ok()?;
        }
        let mut buf = Vec::new();
        reader.take(TAIL).read_to_end(&mut buf).ok()?;
        dialogue(&buf)
    }
}

// Windows canonicalize adds the verbatim prefix even for a regular drive path.
// Compare both spellings before accessing the path from the thread index.
#[cfg(windows)]
fn local_path(path: PathBuf) -> Option<PathBuf> {
    use std::path::{Component, Prefix};
    match path.components().next()? {
        Component::Prefix(p) => match p.kind() {
            Prefix::Disk(_) if path.is_absolute() => Some(PathBuf::from(format!(
                r"\\?\{}",
                path.to_str()?.replace('/', r"\")
            ))),
            Prefix::VerbatimDisk(_) => Some(path),
            _ => None,
        },
        _ => None,
    }
}

fn lookup(home: &Path, title: &str) -> Option<Session> {
    if title.trim().is_empty() || title.len() > 1024 {
        return None;
    }
    let db = Connection::open_with_flags(
        home.join("state_5.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    db.busy_timeout(Duration::from_millis(60)).ok()?;
    let mut stmt = db
        .prepare("SELECT id, rollout_path, archived FROM threads WHERE name=?1 OR title=?1 LIMIT 2")
        .ok()?;
    let mut rows = stmt.query([title]).ok()?;
    let row = rows.next().ok()??;
    if row.get::<_, bool>(2).ok()? {
        return None;
    }
    let id = Uuid::parse_str(&row.get::<_, String>(0).ok()?).ok()?;
    let path = PathBuf::from(row.get::<_, String>(1).ok()?);
    #[cfg(windows)]
    let path = local_path(path)?;
    if rows.next().ok()?.is_some()
        || path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
        || !path.is_absolute()
        || !path.starts_with(home.join("sessions"))
        || path.canonicalize().ok()? != path
        || !fs::metadata(&path).ok()?.is_file()
        || !path
            .file_name()?
            .to_str()?
            .ends_with(&format!("-{id}.jsonl"))
    {
        return None;
    }
    Some(Session { id, path })
}

fn dialogue(bytes: &[u8]) -> Option<String> {
    let mut turns: VecDeque<(String, Option<String>)> = VecDeque::new();
    for line in bytes.split_inclusive(|b| *b == b'\n') {
        if !line.ends_with(b"\n") || line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let row: Value = serde_json::from_slice(line).ok()?;
        let p = &row["payload"];
        if row["type"] == "event_msg" && p["type"] == "thread_rolled_back" {
            turns.clear();
        }
        if row["type"] != "response_item" || p["type"] != "message" {
            continue;
        }
        let user = match p["role"].as_str()? {
            "user" => true,
            "assistant" if p["phase"].is_null() || p["phase"] == "final_answer" => false,
            _ => continue,
        };
        let kind = if user { "input_text" } else { "output_text" };
        let text = p["content"]
            .as_array()?
            .iter()
            .filter(|part| part["type"] == kind)
            .filter_map(|part| part["text"].as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('<') && !s.starts_with("# AGENTS.md"))
            .collect::<Vec<_>>()
            .join("\n");
        if text.is_empty() {
            continue;
        }
        if user {
            if turns.len() == MAX_TURNS {
                turns.pop_front();
            }
            turns.push_back((text, None));
        } else if let Some(turn) = turns.back_mut() {
            turn.1 = Some(text);
        }
    }
    let mut lines = VecDeque::new();
    let mut remaining = MAX_CONTEXT_CHARS;
    for (q, a) in turns.into_iter().rev() {
        let mut line = format!(
            "用户：{}",
            q.chars().take(MAX_CONTEXT_CHARS / 2).collect::<String>()
        );
        if let Some(a) = a {
            line.push_str("\nCodex：");
            line.push_str(&a);
        }
        let n = line.chars().count();
        if n > remaining && !lines.is_empty() {
            break;
        }
        lines.push_front(line.chars().take(remaining).collect::<String>());
        remaining = remaining.saturating_sub(n + 1);
    }
    (!lines.is_empty()).then(|| lines.into_iter().collect::<Vec<_>>().join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn message(role: &str, text: &str, phase: &str) -> String {
        let kind = if role == "user" {
            "input_text"
        } else {
            "output_text"
        };
        format!(
            "{}\n",
            json!({"type":"response_item","payload":{"role":role,"type":"message","phase":phase,"content":[{"type":kind,"text":text}]}})
        )
    }

    #[test]
    fn opt_out_skips_lookup_and_unmatched_detection_uses_window() {
        let window = || Ok("窗口".to_owned());
        assert_eq!(
            resolve(&SessionRequest::WindowOnly, || panic!(), window).unwrap(),
            ("窗口".into(), None)
        );
        assert_eq!(
            resolve(&SessionRequest::Detect, || None, window).unwrap(),
            ("窗口".into(), None)
        );
    }

    #[test]
    fn arming_never_reads_window_text_or_rollout() {
        let id = Uuid::new_v4();
        let identify = || {
            Some(Session {
                id,
                path: PathBuf::new(),
            })
        };
        let skip_text = || panic!("arming must skip window content");
        let unmatched = resolve(&SessionRequest::Identify, || None, skip_text).unwrap();
        assert_eq!(unmatched, (String::new(), None));
        let matched = resolve(&SessionRequest::Identify, identify, skip_text).unwrap();
        assert_eq!(matched, (String::new(), Some(identify().unwrap().token())));
    }

    #[test]
    fn verify_rejects_switches_before_and_during_fallback() {
        let id = Uuid::new_v4();
        let identify = || {
            Some(Session {
                id,
                path: PathBuf::new(),
            })
        };
        let (text, token) = resolve(&SessionRequest::Detect, identify, || panic!()).unwrap();
        assert!(text.is_empty());
        let request = SessionRequest::Verify(token.unwrap());
        assert_eq!(
            resolve(&request, identify, || Ok("窗口".into())).unwrap().0,
            "窗口"
        );
        let changed = || {
            Some(Session {
                id: Uuid::new_v4(),
                path: PathBuf::new(),
            })
        };
        assert_eq!(
            resolve(&request, changed, || panic!()).unwrap_err(),
            SESSION_CHANGED
        );
        let switched = std::cell::Cell::new(false);
        assert_eq!(
            resolve(
                &request,
                || if switched.get() {
                    changed()
                } else {
                    identify()
                },
                || {
                    switched.set(true);
                    Ok("其他会话".into())
                }
            )
            .unwrap_err(),
            SESSION_CHANGED
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_paths_accept_local_drive_spellings_only() {
        let expected = PathBuf::from(r"\\?\C:\用户\.codex\sessions\a.jsonl");
        assert_eq!(
            local_path(r"C:\用户\.codex\sessions\a.jsonl".into()).unwrap(),
            expected
        );
        assert_eq!(local_path(expected.clone()).unwrap(), expected);
        for path in [
            r"C:relative",
            r"\\server\share\file",
            r"\\?\UNC\server\share\file",
        ] {
            assert!(local_path(path.into()).is_none());
        }
    }

    #[test]
    fn filters_non_dialogue_and_trims_history() {
        let mut data = String::new();
        for n in 1..=6 {
            data += &message("user", &format!("问题{n}"), "");
            data += &message("assistant", "回答", "final_answer");
        }
        data += &message("developer", "开发说明", "");
        data += &message("user", "<environment_context>配置", "");
        data += &message("assistant", "进度", "commentary");
        data+="{\"type\":\"response_item\",\"payload\":{\"type\":\"function_call_output\",\"output\":\"工具\"}}\n{\"unfinished";
        let text = dialogue(data.as_bytes()).unwrap();
        assert!(text.starts_with("用户：问题2"));
        assert_eq!(text.matches("Codex：回答").count(), 5);
        for skipped in ["开发说明", "工具", "进度", "配置", "问题1"] {
            assert!(!text.contains(skipped));
        }
    }

    #[test]
    fn rollback_and_size_limit() {
        let mut data = message("user", "已撤回", "");
        data += "{\"type\":\"event_msg\",\"payload\":{\"type\":\"thread_rolled_back\"}}\n";
        assert!(dialogue(data.as_bytes()).is_none());
        data += &message("user", "新问题", "");
        data += &message("assistant", &"好".repeat(18000), "final_answer");
        assert_eq!(
            dialogue(data.as_bytes()).unwrap().chars().count(),
            MAX_CONTEXT_CHARS
        );
    }

    #[test]
    fn rejects_wrong_metadata_ambiguous_titles_and_paths_outside_sessions() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir_all(dir.join("sessions")).unwrap();
        let home = dir.canonicalize().unwrap();
        let db = Connection::open(home.join("state_5.sqlite")).unwrap();
        db.execute_batch(
            "CREATE TABLE threads(id TEXT,name TEXT,title TEXT,archived INTEGER,rollout_path TEXT)",
        )
        .unwrap();
        let id = Uuid::new_v4().to_string();
        let path = home.join("sessions").join(format!("rollout-{id}.jsonl"));
        db.execute(
            "INSERT INTO threads VALUES(?1,'聊天','原题',0,?2)",
            [&id, path.to_str().unwrap()],
        )
        .unwrap();
        fs::write(
            &path,
            "{\"type\":\"session_meta\",\"payload\":{\"id\":\"wrong\"}}\n",
        )
        .unwrap();
        assert!(lookup(&home, "聊天").unwrap().read().is_none());
        fs::write(
            &path,
            format!(
                "{}\n{}",
                json!({"type":"session_meta","payload":{"id":id}}),
                message("user", "你好", "")
            ),
        )
        .unwrap();
        assert_eq!(lookup(&home, "聊天").unwrap().read().unwrap(), "用户：你好");
        let request = SessionRequest::Verify(lookup(&home, "聊天").unwrap().token());
        assert_eq!(
            resolve(&request, || lookup(&home, "聊天"), || panic!())
                .unwrap()
                .0,
            "用户：你好"
        );
        db.execute_batch("INSERT INTO threads VALUES('other','重复','聊天',0,'')")
            .unwrap();
        assert!(lookup(&home, "聊天").is_none());
        fs::remove_file(&path).unwrap();
        let other = home.join("outside");
        fs::write(&other, "").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&other, &path).unwrap();
            assert!(lookup(&home, "原题").is_none());
        }
        db.execute(
            "UPDATE threads SET rollout_path=?1 WHERE id=?2",
            [other.to_str().unwrap(), &id],
        )
        .unwrap();
        assert!(lookup(&home, "原题").is_none());
        drop(db);
        fs::remove_dir_all(home).unwrap();
    }
}
