use std::time::Duration;

use semver::Version;
use serde::Deserialize;
use tauri::{ipc::Channel, AppHandle, State, WebviewWindow};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

use crate::{models::AppUpdateInfo, CodexState};

const CHANNEL: &str = "https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/updater";
const LATEST: &str = "https://api.github.com/repos/Li-Rui-Zhe/VibeKarma/releases/latest";
const NETWORK: &str = "无法连接 GitHub，请检查网络后重试。";
const INVALID: &str = "更新信息与正式版不匹配，请稍后重新检查。";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    prerelease: bool,
    draft: bool,
}

fn newer(release: Release, current: &Version) -> Result<Option<Version>, String> {
    let next =
        Version::parse(release.tag_name.strip_prefix('v').ok_or(INVALID)?).map_err(|_| INVALID)?;
    if release.draft || release.prerelease || !next.pre.is_empty() || !next.build.is_empty() {
        return Err(INVALID.into());
    }
    Ok((next > *current).then_some(next))
}

fn asset(version: &Version, os: &str, arch: &str) -> Result<String, String> {
    let suffix = match (os, arch) {
        ("macos", "aarch64") => "aarch64.app.tar.gz",
        ("macos", "x86_64") => "x64.app.tar.gz",
        ("windows", "x86_64") => "x64-setup.exe",
        _ => return Err("当前平台暂不支持应用内更新。".into()),
    };
    Ok(format!("{CHANNEL}/VibeKarma_{version}_{suffix}"))
}

async fn available(app: &AppHandle, window: &WebviewWindow) -> Result<Option<Update>, String> {
    if window.label() != "main" {
        return Err("请从主窗口检查更新。".into());
    }
    let timeout = Duration::from_secs(15);
    let release: Release = reqwest::Client::builder()
        .user_agent("VibeKarma")
        .timeout(timeout)
        .build()
        .map_err(|_| NETWORK)?
        .get(LATEST)
        .send()
        .await
        .and_then(|res| res.error_for_status())
        .map_err(|_| NETWORK)?
        .json()
        .await
        .map_err(|_| INVALID)?;
    let Some(version) = newer(release, &app.package_info().version)? else {
        return Ok(None);
    };
    let expected = asset(&version, std::env::consts::OS, std::env::consts::ARCH)?;
    let endpoint = format!("{CHANNEL}/update.json");
    let update = app
        .updater_builder()
        .timeout(timeout)
        .endpoints(vec![endpoint.parse().map_err(|_| INVALID)?])
        .and_then(|builder| builder.build())
        .map_err(|_| INVALID)?
        .check()
        .await
        .map_err(|_| format!("已发布 v{version}，暂时无法获取更新包，请稍后重试。"))?
        .ok_or(INVALID)?;
    if update.version != version.to_string() || update.download_url.as_str() != expected {
        return Err(INVALID.into());
    }
    Ok(Some(update))
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<AppUpdateInfo>, String> {
    Ok(available(&app, &window).await?.map(|update| AppUpdateInfo {
        version: update.version,
        notes: update.body.unwrap_or_default().chars().take(4000).collect(),
    }))
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, CodexState>,
    version: String,
    progress: Channel<u32>,
) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("开发模式仅支持检查更新，请用已安装的正式版进行升级。".into());
    }
    #[cfg(target_os = "macos")]
    {
        let path = std::env::current_exe().map_err(|_| INVALID)?;
        if path.starts_with("/Volumes")
            || path
                .components()
                .any(|c| c.as_os_str() == "AppTranslocation")
            || !path
                .parent()
                .is_some_and(|dir| dir.ends_with("Contents/MacOS"))
        {
            return Err("请先将 VibeKarma 拖入「应用程序」并从那里打开。".into());
        }
    }
    let mut update = available(&app, &window).await?.ok_or(INVALID)?;
    if version != update.version {
        return Err(INVALID.into());
    }
    update.timeout = Some(Duration::from_secs(180));
    let mut retried = false;
    let bytes = loop {
        let mut received = 0u64;
        let mut last = 0;
        let _ = progress.send(0);
        let result = update
            .download(
                |len, total| {
                    received += len as u64;
                    if let Some(size) = total.filter(|n| *n > 0) {
                        let percent = (received.saturating_mul(100) / size).min(99) as u32;
                        if percent != last {
                            last = percent;
                            let _ = progress.send(percent);
                        }
                    }
                },
                || {},
            )
            .await;
        match result {
            Ok(data) => break data,
            Err(Error::Reqwest(_) | Error::Network(_)) if !retried => {
                retried = true;
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            Err(Error::Reqwest(_) | Error::Network(_)) => return Err(NETWORK.into()),
            Err(_) => return Err("更新包校验失败，已停止安装。请重新检查更新。".into()),
        }
    };
    let manager = state.get()?;
    let _guard = manager.lock_for_restart()?;
    progress.send(100).map_err(|_| "更新窗口已关闭。")?;
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|_| "无法启动安装程序。")?
        .map_err(|_| "安装失败，请检查应用目录权限或手动覆盖安装。")?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_upgrades_only() {
        let check = |tag: &str| {
            newer(
                Release {
                    tag_name: tag.into(),
                    draft: false,
                    prerelease: false,
                },
                &Version::new(0, 6, 0),
            )
        };
        assert!(check("v0.5.1").unwrap().is_none());
        assert!(check("v0.6.0").unwrap().is_none());
        assert_eq!(check("v0.10.0").unwrap(), Some(Version::new(0, 10, 0)));
        for bad in [
            "v1.0.0-beta",
            "v1.0.0+meta",
            "updater-v1.0.0",
            "v1.0.0/other",
        ] {
            assert!(check(bad).is_err());
        }
    }

    #[test]
    fn platform_packages() {
        let v = Version::new(1, 2, 3);
        for (os, arch, name) in [
            ("macos", "aarch64", "aarch64.app.tar.gz"),
            ("macos", "x86_64", "x64.app.tar.gz"),
            ("windows", "x86_64", "x64-setup.exe"),
        ] {
            assert_eq!(
                asset(&v, os, arch).unwrap(),
                format!("https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/updater/VibeKarma_1.2.3_{name}")
            );
        }
        assert!(asset(&v, "windows", "aarch64").is_err());
    }
}

// Run by scripts/prepare-updates.mjs on the signing Mac. Always install into a fresh sandbox.
#[cfg(all(test, target_os = "macos"))]
#[test]
#[ignore = "requires staged update packages"]
fn verify_staged_packages() {
    use std::{fs, path::PathBuf, process::Command};
    use tauri::test::{mock_builder, mock_context, noop_assets};

    let dir = PathBuf::from(std::env::var_os("VK_STAGE").unwrap());
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(dir.join("update.json")).unwrap()).unwrap();
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let v = Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
    assert_eq!(manifest["version"], v.to_string());
    let smoke = std::env::var_os("VK_SMOKE_KEY");
    let key = match &smoke {
        Some(file) => fs::read_to_string(file).unwrap(),
        None => config["plugins"]["updater"]["pubkey"]
            .as_str()
            .unwrap()
            .into(),
    };
    let mut context = mock_context(noop_assets());
    context
        .config_mut()
        .plugins
        .0
        .insert("updater".into(), config["plugins"]["updater"].clone());
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    for (target, os, arch) in [
        ("darwin-aarch64", "macos", "aarch64"),
        ("darwin-x86_64", "macos", "x86_64"),
        ("windows-x86_64", "windows", "x86_64"),
    ] {
        if smoke.is_some() && arch != std::env::consts::ARCH {
            continue;
        }
        if smoke.is_some() && os != "macos" {
            continue;
        }
        let tmp = tempfile::tempdir().unwrap();
        let bundle = tmp.path().join("VibeKarma.app");
        let exe = bundle.join("Contents/MacOS/vibekarma");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, b"old").unwrap();
        let builder = app.updater_builder().pubkey(key.trim());
        let builder = if smoke.is_some() {
            builder
        } else {
            builder.target(target)
        };
        let updater = builder
            .executable_path(&exe)
            .endpoints(vec![format!("{CHANNEL}/update.json").parse().unwrap()])
            .unwrap()
            .build()
            .unwrap();
        let update = updater.restore_update(manifest.clone()).unwrap().unwrap();
        let url = asset(&v, os, arch).unwrap();
        assert_eq!(update.download_url.as_str(), url);
        let mut bytes = fs::read(dir.join(url.rsplit('/').next().unwrap())).unwrap();
        update.verify(&bytes).unwrap();
        // v0.6.0 requires the target version in both the tag and filename.
        if smoke.is_none() {
            let legacy: serde_json::Value =
                serde_json::from_slice(&fs::read(dir.join("latest.json")).unwrap()).unwrap();
            assert_eq!(legacy["version"], manifest["version"]);
            let bridge = updater.restore_update(legacy).unwrap().unwrap();
            let name = url.rsplit('/').next().unwrap();
            assert_eq!(
                bridge.download_url.as_str(),
                format!(
                    "https://github.com/Li-Rui-Zhe/VibeKarma/releases/download/updater-v{v}/{name}"
                )
            );
            bridge.verify(&bytes).unwrap();
        }
        let mut wrong = manifest.clone();
        wrong["version"] = serde_json::json!("99.0.0");
        assert!(updater
            .restore_update(wrong)
            .unwrap()
            .unwrap()
            .verify(&bytes)
            .is_err());
        bytes[0] ^= 1;
        assert!(update.verify(&bytes).is_err());
        bytes[0] ^= 1;
        if os == "macos" {
            update.install(&bytes).unwrap();
            assert!(exe.metadata().unwrap().len() > 3);
            assert!(Command::new("codesign")
                .args(["--verify", "--strict"])
                .arg(&bundle)
                .status()
                .unwrap()
                .success());
        }
    }
}
