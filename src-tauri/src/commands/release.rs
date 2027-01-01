//! The releases of Nixe on GitHub: the newest one for the manual update check of the Android app
//! (#1627), where the APK is installed by hand, so the app only says that there is a newer one and
//! where it is. Read-only, and only when the user asks ([updater.md](../../../docs/updater.md)).

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{plugin::TauriPlugin, AppHandle, Wry};

use crate::command_error::{blocking, CommandError};

/// The newest release that is no draft and no pre-release.
const LATEST_RELEASE: &str = "https://api.github.com/repos/GravionLabs/nixe/releases/latest";
/// Where the packages of a release are; a link elsewhere is not offered.
const DOWNLOADS: &str = "https://github.com/GravionLabs/nixe/releases/download/";
/// The answer of the API is read only up to here.
const MAX_ANSWER_BYTES: u64 = 2 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);

/// The helix plugin, on every platform: `release_notes` of this repository (#2212) and, on the
/// desktop, the updater, which it registers itself (twice is an error). It reaches GitHub only when
/// the user asks (frontend); nothing runs at startup.
pub(crate) fn helix_plugin() -> TauriPlugin<Wry> {
    tauri_plugin_helix::Builder::default()
        .repository("GravionLabs/nixe")
        .build()
}

/// A release newer than the running app.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct AndroidRelease {
    pub version: String,
    /// The link to the APK.
    pub url: String,
}

/// The latest release when it is newer than the running app, `None` else. Reaches the network,
/// and only the Android app calls it, when the user asks.
#[tauri::command]
pub(crate) async fn android_release_check(
    app: AppHandle,
) -> Result<Option<AndroidRelease>, CommandError> {
    let current = app.package_info().version.to_string();
    blocking(move || newer_release(&fetch(LATEST_RELEASE, MAX_ANSWER_BYTES)?, &current)).await
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

/// The body of the answer to `url`, read up to `limit` bytes.
fn fetch(url: &str, limit: u64) -> Result<String, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(TIMEOUT))
        .user_agent("nixe")
        .build()
        .into();
    agent
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .call()
        .and_then(|mut answer| {
            answer
                .body_mut()
                .with_config()
                .limit(limit)
                .read_to_string()
        })
        .map_err(|e| format!("network: {e}"))
}

/// The release of `answer` when it is newer than the version `current`, `None` else.
fn newer_release(answer: &str, current: &str) -> Result<Option<AndroidRelease>, String> {
    let release: Release =
        serde_json::from_str(answer).map_err(|e| format!("the answer is no release: {e}"))?;
    let version = release
        .tag_name
        .strip_prefix('v')
        .unwrap_or(&release.tag_name);
    let latest = order(version).ok_or_else(|| format!("not a version: {}", release.tag_name))?;
    let running = order(current).ok_or_else(|| format!("not a version: {current}"))?;
    if latest <= running {
        return Ok(None);
    }
    let name = format!("Nixe_{version}_android_arm64.apk");
    let apk = release
        .assets
        .into_iter()
        .find(|a| a.name == name && a.browser_download_url.starts_with(DOWNLOADS))
        .ok_or_else(|| format!("the release {version} has no {name}"))?;
    Ok(Some(AndroidRelease {
        version: version.to_string(),
        url: apk.browser_download_url,
    }))
}

/// What a version `major.minor.patch[-pre]` is ordered by: a pre-release (`1.2.0-rc011`) comes
/// before its release.
fn order(version: &str) -> Option<(u64, u64, u64, bool)> {
    let (numbers, pre) = match version.split_once('-') {
        Some((numbers, _)) => (numbers, true),
        None => (version, false),
    };
    let mut parts = numbers.split('.').map(|part| part.parse::<u64>().ok());
    let found = (parts.next()??, parts.next()??, parts.next()??, !pre);
    parts.next().is_none().then_some(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(tag: &str, asset: &str, url: &str) -> String {
        serde_json::json!({
            "tag_name": tag,
            "assets": [
                { "name": "SHA256SUMS", "browser_download_url": format!("{DOWNLOADS}{tag}/SHA256SUMS") },
                { "name": asset, "browser_download_url": url },
            ],
        })
        .to_string()
    }

    const APK: &str = "https://github.com/GravionLabs/nixe/releases/download/v1.10.0/Nixe_1.10.0_android_arm64.apk";

    fn latest() -> String {
        answer("v1.10.0", "Nixe_1.10.0_android_arm64.apk", APK)
    }

    #[test]
    fn a_newer_release_is_offered_with_the_link_to_its_apk() {
        // 1.10.0 is newer than 1.9.0: numbers, not text.
        for current in ["1.9.0", "1.9.12", "0.1.0", "1.10.0-rc002"] {
            assert_eq!(
                newer_release(&latest(), current),
                Ok(Some(AndroidRelease {
                    version: "1.10.0".into(),
                    url: APK.into(),
                })),
                "{current}"
            );
        }
    }

    #[test]
    fn the_same_or_an_older_release_is_not_offered() {
        for current in ["1.10.0", "1.10.1", "2.0.0", "1.11.0-rc001"] {
            assert_eq!(newer_release(&latest(), current), Ok(None), "{current}");
        }
    }

    #[test]
    fn a_newer_release_without_an_apk_of_nixe_is_an_error() {
        for (asset, url) in [
            ("Nixe_1.10.0_x64.dmg", APK),
            (
                "Nixe_1.10.0_android_arm64.apk",
                "https://example.org/Nixe.apk",
            ),
        ] {
            let error = newer_release(&answer("v1.10.0", asset, url), "1.9.0").unwrap_err();
            assert!(
                error.contains("has no Nixe_1.10.0_android_arm64.apk"),
                "{error}"
            );
        }
    }

    #[test]
    fn an_answer_that_is_no_release_or_version_is_an_error() {
        assert!(newer_release("", "1.0.0").is_err());
        assert!(newer_release(r#"{"message":"rate limit"}"#, "1.0.0").is_err());
        for tag in ["latest", "v1.2", "v1.2.3.4", "v1.x.0"] {
            let text = answer(tag, "a", APK);
            assert!(newer_release(&text, "1.0.0").is_err(), "{tag}");
        }
        assert!(newer_release(&latest(), "").is_err());
    }
}
