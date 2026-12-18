use std::{
    collections::HashMap, ffi::OsString, os::unix::ffi::OsStringExt, path::PathBuf, process::Stdio,
    time::Duration,
};

use tokio::{process::Command, sync::OnceCell, time::timeout};

use super::resolver::candidates_on_path;

const DESKTOP_BUNDLE_NAMES: [&str; 2] = ["Codex.app", "ChatGPT.app"];
static SHELL_PATH: OnceCell<Option<OsString>> = OnceCell::const_new();

pub(super) async fn load_shell_path() {
    SHELL_PATH.get_or_init(read_shell_path).await;
}

pub(super) fn shell_path() -> Option<OsString> {
    SHELL_PATH.get().cloned().flatten()
}

// Finder launches lack the login shell's PATH. Limit the probe to CLI discovery
// so a slow shell profile cannot block creation of the main window.
async fn read_shell_path() -> Option<OsString> {
    let shell = std::env::var_os("SHELL").unwrap_or_else(|| "/bin/zsh".into());
    let child = Command::new(shell)
        .args(["-ilc", "exec /usr/bin/printenv PATH"])
        .current_dir(std::env::var_os("HOME")?)
        .env("DISABLE_AUTO_UPDATE", "true")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0)
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    let group = child.id()? as libc::pid_t;
    let output = match timeout(Duration::from_secs(2), child.wait_with_output()).await {
        Ok(result) => result.ok()?,
        Err(_) => {
            // SAFETY: process_group(0) isolated this probe and its child processes.
            unsafe { libc::killpg(group, libc::SIGKILL) };
            return None;
        }
    };
    if !output.status.success() {
        return None;
    }
    let path = output.stdout.strip_suffix(b"\n").unwrap_or(&output.stdout);
    let last_line = path.rsplit(|byte| *byte == b'\n').next()?;
    (!last_line.is_empty()).then(|| OsString::from_vec(last_line.to_vec()))
}

pub(super) fn external_candidates() -> Vec<PathBuf> {
    let environment = std::env::vars_os().collect::<HashMap<_, _>>();
    external_candidates_from(&environment)
}

pub(super) fn desktop_candidates() -> Vec<PathBuf> {
    let environment = std::env::vars_os().collect::<HashMap<_, _>>();
    desktop_candidates_from(&environment)
}

fn external_candidates_from(environment: &HashMap<OsString, OsString>) -> Vec<PathBuf> {
    let mut candidates = candidates_on_path(&["codex"]);
    candidates.extend([
        PathBuf::from("/opt/homebrew/bin/codex"),
        PathBuf::from("/usr/local/bin/codex"),
    ]);

    if let Some(pnpm_home) = environment.get(&OsString::from("PNPM_HOME")) {
        candidates.push(PathBuf::from(pnpm_home).join("codex"));
    }
    if let Some(npm_prefix) = environment.get(&OsString::from("NPM_CONFIG_PREFIX")) {
        candidates.push(PathBuf::from(npm_prefix).join("bin/codex"));
    }

    if let Some(home) = environment.get(&OsString::from("HOME")).map(PathBuf::from) {
        candidates.extend([
            home.join(".local/bin/codex"),
            home.join(".npm-global/bin/codex"),
            home.join("Library/pnpm/codex"),
            home.join(".bun/bin/codex"),
            home.join(".volta/bin/codex"),
            home.join(".nvm/current/bin/codex"),
        ]);

        if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
            let mut versioned = versions
                .filter_map(Result::ok)
                .map(|entry| entry.path().join("bin/codex"))
                .collect::<Vec<_>>();
            versioned.sort_by(|left, right| right.cmp(left));
            candidates.extend(versioned);
        }
    }
    candidates
}

fn desktop_candidates_from(environment: &HashMap<OsString, OsString>) -> Vec<PathBuf> {
    let mut applications = vec![PathBuf::from("/Applications")];
    if let Some(home) = environment.get(&OsString::from("HOME")).map(PathBuf::from) {
        applications.push(home.join("Applications"));
    }

    applications
        .into_iter()
        .flat_map(|root| {
            DESKTOP_BUNDLE_NAMES.into_iter().flat_map(move |bundle| {
                let resources = root.join(bundle).join("Contents/Resources");
                [
                    resources.join("codex"),
                    resources.join("codex-cli/CodexCLI.app/Contents/MacOS/codex"),
                ]
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::{collections::HashMap, ffi::OsString, path::PathBuf};

    use super::{desktop_candidates_from, external_candidates_from};

    #[test]
    fn runtime_discovery_never_panics() {
        let _ = super::external_candidates();
        let _ = super::desktop_candidates();
    }

    #[test]
    fn common_macos_install_directories_are_discovered() {
        let environment = HashMap::from([
            (OsString::from("PATH"), OsString::new()),
            (OsString::from("HOME"), OsString::from("/Users/demo")),
            (
                OsString::from("NPM_CONFIG_PREFIX"),
                OsString::from("/Users/demo/.npm-global"),
            ),
        ]);
        let candidates = external_candidates_from(&environment);
        assert!(candidates.contains(&PathBuf::from("/opt/homebrew/bin/codex")));
        assert!(candidates.contains(&PathBuf::from("/Users/demo/Library/pnpm/codex")));
        assert!(candidates.contains(&PathBuf::from("/Users/demo/.bun/bin/codex")));
        assert!(candidates.contains(&PathBuf::from("/Users/demo/.npm-global/bin/codex")));
    }

    #[test]
    fn nested_cli_is_discovered_in_system_and_user_applications() {
        let environment = HashMap::from([(OsString::from("HOME"), OsString::from("/Users/demo"))]);
        let candidates = desktop_candidates_from(&environment);
        for root in ["/Applications", "/Users/demo/Applications"] {
            for bundle in ["Codex.app", "ChatGPT.app"] {
                assert!(candidates.contains(&PathBuf::from(format!(
                    "{root}/{bundle}/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
                ))));
            }
        }
    }

    #[test]
    fn desktop_bundle_is_only_a_fallback_candidate() {
        let environment = HashMap::from([(OsString::from("HOME"), OsString::from("/Users/demo"))]);
        let candidates = desktop_candidates_from(&environment);
        assert_eq!(
            candidates[0],
            PathBuf::from("/Applications/Codex.app/Contents/Resources/codex")
        );
        assert!(candidates.contains(&PathBuf::from(
            "/Users/demo/Applications/ChatGPT.app/Contents/Resources/codex"
        )));
    }
}
