//! The releases of Nixe on GitHub: the newest one for the manual update check of the Android app
//! (#1627), where the APK is installed by hand, so the app only says that there is a newer one and
//! where it is; and the notes of the recent ones for *Show release notes* (#1990). Read-only, and
//! only when the user asks ([updater.md](../../../docs/updater.md)).

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::command_error::{blocking, CommandError};

/// The newest release that is no draft and no pre-release.
const LATEST_RELEASE: &str = "https://api.github.com/repos/GravionLabs/nixe/releases/latest";
/// The newest releases; older ones are on the releases page.
const RECENT_RELEASES: &str = "https://api.github.com/repos/GravionLabs/nixe/releases?per_page=30";
/// Where the packages of a release are; a link elsewhere is not offered.
const DOWNLOADS: &str = "https://github.com/GravionLabs/nixe/releases/download/";
/// The answer of the API is read only up to here.
const MAX_ANSWER_BYTES: u64 = 2 * 1024 * 1024;
/// The same for the list: each release names all its files.
const MAX_LIST_BYTES: u64 = 8 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);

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

/// The notes of one release.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct ReleaseNote {
    pub version: String,
    /// Markdown, as git-cliff wrote it.
    pub notes: String,
}

/// The notes of the recent releases newer than the version `since` (all of them without one),
/// newest first. Reaches the network, and only when the user opens the release notes.
#[tauri::command]
pub(crate) async fn release_notes(since: Option<String>) -> Result<Vec<ReleaseNote>, CommandError> {
    blocking(move || notes_since(&fetch(RECENT_RELEASES, MAX_LIST_BYTES)?, since.as_deref())).await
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

#[derive(Deserialize)]
struct ListedRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    body: Option<String>,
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

/// The notes of the releases of `answer` that are newer than `since`, newest first, without drafts,
/// pre-releases and tags that are no version.
fn notes_since(answer: &str, since: Option<&str>) -> Result<Vec<ReleaseNote>, String> {
    let releases: Vec<ListedRelease> = serde_json::from_str(answer)
        .map_err(|e| format!("the answer is no list of releases: {e}"))?;
    let since = since
        .map(|v| order(v).ok_or_else(|| format!("not a version: {v}")))
        .transpose()?;
    let mut found: Vec<_> = releases
        .into_iter()
        .filter(|release| !release.draft && !release.prerelease)
        .filter_map(|release| {
            let tag = &release.tag_name;
            let version = tag.strip_prefix('v').unwrap_or(tag).to_string();
            let key = order(&version)?;
            since.is_none_or(|since| key > since).then(|| {
                let notes = notes_of(release.body.as_deref().unwrap_or_default());
                (key, ReleaseNote { version, notes })
            })
        })
        .collect();
    found.sort_by_key(|(key, _)| std::cmp::Reverse(*key));
    Ok(found.into_iter().map(|(_, note)| note).collect())
}

/// The sections of a release body: git-cliff puts the header of the changelog and a heading with
/// the version and date before them, which the view does not repeat.
fn notes_of(body: &str) -> String {
    let lines: Vec<&str> = body.lines().collect();
    let start = lines
        .iter()
        .position(|line| line.starts_with("## ["))
        .map_or(0, |heading| heading + 1);
    lines[start..].join("\n").trim().to_string()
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

    fn listed(tag: &str, draft: bool, prerelease: bool, body: &str) -> serde_json::Value {
        serde_json::json!({
            "tag_name": tag, "draft": draft, "prerelease": prerelease, "body": body,
        })
    }

    fn list() -> String {
        serde_json::json!([
            listed("v1.9.0", false, false, "nine"),
            listed(
                "v1.10.0",
                false,
                false,
                "# Changelog\r\n\r\n---\r\n\r\n## [1.10.0] — 2026-12-01\r\n\r\n### Features\r\n- ten\r\n\r\n"
            ),
            listed("v1.11.0", true, false, "draft"),
            listed("v1.12.0-rc001", false, true, "pre"),
            listed("nightly", false, false, "no version"),
            { "tag_name": "v1.8.0", "draft": false, "prerelease": false, "body": null },
        ])
        .to_string()
    }

    fn note(version: &str, notes: &str) -> ReleaseNote {
        ReleaseNote {
            version: version.into(),
            notes: notes.into(),
        }
    }

    #[test]
    fn the_notes_after_a_version_are_listed_newest_first_without_drafts_and_pre_releases() {
        assert_eq!(
            notes_since(&list(), Some("1.8.0")),
            Ok(vec![
                note("1.10.0", "### Features\n- ten"),
                note("1.9.0", "nine")
            ])
        );
        assert_eq!(notes_since(&list(), Some("1.10.0")), Ok(vec![]));
    }

    #[test]
    fn without_a_version_every_published_release_is_listed() {
        assert_eq!(
            notes_since(&list(), None),
            Ok(vec![
                note("1.10.0", "### Features\n- ten"),
                note("1.9.0", "nine"),
                note("1.8.0", ""),
            ])
        );
    }

    #[test]
    fn a_list_that_cannot_be_read_is_an_error() {
        assert!(notes_since(r#"{"message":"rate limit"}"#, None).is_err());
        assert!(notes_since("", None).is_err());
        assert!(notes_since("[]", Some("x")).is_err());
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
