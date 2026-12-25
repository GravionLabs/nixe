//! The share queue (#945, #1535, #1536, `docs/links.md`, "Share from iOS"): the share extension
//! of the iOS app ("Share → Nixe") writes each shared URL with its title as one file into the
//! folder [`DIR`] of the app group [`APP_GROUP`]; the share target of the Android app
//! (`ShareTarget.kt`, `ShareQueue.kt`) writes links, texts and images into [`DIR`] of its private storage. The app
//! reads the folder when a vault opens and when it returns to the foreground. A link becomes a
//! link note, a text a new note in the capture inbox, an image a file in the inbox. The page of a
//! link is fetched like on the desktop (#946): its title, description and reader text fill the
//! note. A page that cannot be fetched still gives a note with the URL and the shared title; the
//! reason is logged.
//!
//! One file per entry, so two processes never write the same file: the writer writes
//! `<milliseconds since 1970>-<uuid>.json` atomically (an image lies next to it, written before),
//! the app reads the files in name order and removes one only after its note or image is written
//! (or its note found). An entry that cannot be read, has an unknown version or kind, no
//! `http(s)` URL or no image file is skipped and stays in the folder; the others are saved.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, FixedOffset};
use serde::Deserialize;
use tauri::{AppHandle, Manager};

use super::fetch::{self, Fetcher};
use super::note::{self, Note};
use super::url::{self, is_url};
use super::{free_path, host_of, KnownUrls, DEFAULT_FOLDER};
use crate::vault::config::Config;
use crate::{attachments, capture, fileops, settings, write};

#[cfg(mobile)]
pub mod clip;

/// The app group of the app and of its share extension (`nixe_iOS.entitlements`). `main.mm` and
/// the extension name it too; a test keeps them equal.
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "`main.mm` and the share extension name it; a test keeps them equal"
    )
)]
pub const APP_GROUP: &str = "group.dev.nixe.app";
/// The folder of the queue in the container of [`APP_GROUP`].
pub const DIR: &str = "share-queue";
/// The variable through which `main.mm` hands the container of [`APP_GROUP`] to the core.
pub const CONTAINER_ENV: &str = "NIXE_APP_GROUP_CONTAINER";
/// The version of a link entry without a `kind`; the iOS share extension writes it as `version`.
pub const VERSION: u64 = 1;
/// The version of an entry that names its `kind`.
const KINDS_VERSION: u64 = 2;

/// One entry of the queue. Version 1 is a [`Link`] without `kind`; version 2 is
/// `{"version": 2, "kind": "link" | "text" | "image", …}`.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Entry {
    Link(Link),
    Text(Text),
    Image(Image),
}

/// `{"url": "…", "title": "…", "shared": "…"}`.
#[derive(Debug, Deserialize)]
struct Link {
    url: String,
    /// The title as the sharing app gave it; empty or missing: the host of the URL.
    #[serde(default)]
    title: Option<String>,
    /// When it was shared (RFC 3339); becomes `saved` of the note.
    #[serde(default)]
    shared: Option<String>,
}

/// `{"text": "…", "subject": "…", "shared": "…"}`.
#[derive(Debug, Deserialize)]
struct Text {
    text: String,
    /// The first line of the note, when it says more than the text.
    #[serde(default)]
    subject: Option<String>,
    #[serde(default)]
    shared: Option<String>,
}

/// `{"file": "…", "name": "…", "shared": "…"}`.
#[derive(Debug, Deserialize)]
struct Image {
    /// The name of the image file next to the entry.
    file: String,
    /// The name it gets in the inbox; empty or missing: `file`.
    #[serde(default)]
    name: Option<String>,
}

/// What an entry was saved as.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Link,
    Text,
    Image,
}

/// What became of one entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// A new link note, text note or image (absolute path).
    Saved(Kind, PathBuf),
    /// A link note held the URL already (absolute path).
    Existing(PathBuf),
    /// Skipped with the reason; the entry stays in the queue.
    Skipped(String),
}

/// The entries of one run in queue order: the file name and what became of it.
pub type Report = Vec<(String, Outcome)>;

/// One run at a time: a vault that opens and a return to the foreground may come together.
static RUN: Mutex<()> = Mutex::new(());

/// The queue folder of this device. Android: [`DIR`] in the private storage of the app, where
/// `ShareQueue.kt` writes. Else: [`container_queue_dir`].
pub fn queue_dir(app: &AppHandle) -> Option<PathBuf> {
    if cfg!(target_os = "android") {
        // Tauri's `app_data_dir` is `Context.dataDir` there.
        app.path().app_data_dir().ok().map(|data| data.join(DIR))
    } else {
        container_queue_dir()
    }
}

/// The queue folder in the container of the app group, from [`CONTAINER_ENV`].
fn container_queue_dir() -> Option<PathBuf> {
    std::env::var_os(CONTAINER_ENV)
        .filter(|v| !v.is_empty())
        .map(|container| PathBuf::from(container).join(DIR))
}

/// The entry files of `queue` in name order (the order they were shared in).
fn entry_files(queue: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(queue) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension().is_some_and(|x| x == "json")
                && !p
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with('.'))
        })
        .collect();
    files.sort();
    files
}

/// How many entries of `queue` wait to be saved: those a run can read. A skipped entry (not
/// readable, an empty text, no image file) does not count.
pub fn pending(queue: &Path) -> usize {
    entry_files(queue)
        .iter()
        .filter_map(|file| std::fs::read_to_string(file).ok())
        .filter_map(|text| parse(&text).ok())
        .filter(|entry| match entry {
            Entry::Link(_) => true,
            Entry::Text(text) => !text.text.trim().is_empty(),
            Entry::Image(image) => payload(queue, image).is_ok(),
        })
        .count()
}

/// [`pending`] of the queue of this device; 0 where there is none.
#[tauri::command]
pub fn share_queue_pending(app: AppHandle) -> usize {
    queue_dir(&app).map_or(0, |queue| pending(&queue))
}

/// The entry of `text`, or why it is skipped.
fn parse(text: &str) -> Result<Entry, String> {
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("not readable: {e}"))?;
    let entry = match value.get("version").and_then(serde_json::Value::as_u64) {
        Some(VERSION) => serde_json::from_value(value).map(Entry::Link),
        Some(KINDS_VERSION) => serde_json::from_value(value),
        Some(other) => return Err(format!("version {other} is not known")),
        None => return Err("no version".into()),
    }
    .map_err(|e| format!("not readable: {e}"))?;
    if let Entry::Link(link) = &entry {
        if !is_url(&link.url) {
            return Err(format!("{}: not an http or https address", link.url.trim()));
        }
    }
    Ok(entry)
}

/// When an entry was shared, else `now`.
fn shared_at(shared: Option<&str>, now: &DateTime<FixedOffset>) -> DateTime<FixedOffset> {
    shared
        .and_then(|s| DateTime::parse_from_rfc3339(s.trim()).ok())
        .unwrap_or(*now)
}

/// The folder of the link notes: the role `links` of `.nixe/config.json`, else [`DEFAULT_FOLDER`].
fn links_dir(root: &Path) -> Result<PathBuf, String> {
    let folder = Config::load(root)
        .links_folder()
        .unwrap_or_else(|| DEFAULT_FOLDER.to_string());
    let rel = folder.replace('\\', "/");
    let rel = rel.trim_matches('/');
    if folder.starts_with('/') || folder.contains(':') || rel.split('/').any(|c| c == "..") {
        return Err(format!("{folder}: outside the vault"));
    }
    let dir = root.join(rel);
    fileops::create_dir(root, &dir)?;
    Ok(dir)
}

/// Writes the link note of `entry` below the canonical `root`. The page comes from `fetcher`:
/// its title wins over the shared one and its text fills the note; a failed fetch keeps the URL
/// and the shared title and comes back as the second value.
fn save(
    root: &Path,
    entry: &Link,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
) -> Result<(PathBuf, Option<String>), String> {
    let given = entry.url.trim();
    let normalized = url::normalize(given);
    let host = host_of(&normalized);
    let (html, fetch_error) = match fetcher(given) {
        Ok(page) if fetch::file_extension(page.content_type.as_deref()).is_some() => (None, None),
        Ok(page) => (
            Some(fetch::decode(&page.bytes, page.content_type.as_deref())),
            None,
        ),
        Err(why) => (None, Some(why)),
    };
    let meta = note::extract_metadata(html.as_deref().unwrap_or_default());
    let reader = html
        .as_deref()
        .and_then(|h| note::reader_markdown(h, &normalized).ok());
    let shared_title = entry.title.as_deref();
    let title = [
        meta.og_title.as_deref(),
        meta.title.as_deref(),
        shared_title,
    ]
    .into_iter()
    .flatten()
    .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
    .find(|t| !t.is_empty())
    .unwrap_or_else(|| host.clone());
    let saved = shared_at(entry.shared.as_deref(), now)
        .format("%Y-%m-%dT%H:%M:%S%:z")
        .to_string();
    let favicon = meta
        .favicon
        .as_deref()
        .and_then(|href| url::resolve(given, href));
    let site = meta.site_name.clone().unwrap_or_else(|| host.clone());
    let path = free_path(&links_dir(root)?, &note::file_name(&title, &host));
    let text = note::render(&Note {
        url: &normalized,
        title: &title,
        tags: &[],
        saved: &saved,
        status: "unread",
        pinned: false,
        description: meta.description.as_deref(),
        image: meta.image.as_deref(),
        favicon: favicon.as_deref(),
        site: Some(&site),
        archive_files: &[],
        archive: reader.as_deref(),
        notes: None,
    });
    let write_root = write::write_root(Some(root), None, &path)?;
    write::write_text_file(&write_root, &path, &text)?;
    Ok((path, fetch_error))
}

/// Writes the text of `entry` as a new note of the capture inbox, named after the time it was
/// shared.
fn save_text(
    root: &Path,
    config: &capture::Config,
    entry: &Text,
    now: &DateTime<FixedOffset>,
) -> Result<PathBuf, String> {
    let inbox = capture::Config {
        target: capture::Target::Inbox,
        ..config.clone()
    };
    let subject = entry.subject.as_deref().map(str::trim).unwrap_or_default();
    let text = if subject.is_empty() || subject == entry.text.trim() {
        entry.text.clone()
    } else {
        format!("{subject}\n\n{}", entry.text)
    };
    capture::save(
        root,
        &inbox,
        &text,
        &shared_at(entry.shared.as_deref(), now),
    )
}

/// The image file of `entry`: a regular file of the queue folder that is no entry itself.
fn payload(queue: &Path, entry: &Image) -> Result<PathBuf, String> {
    let file = Path::new(&entry.file);
    if file.file_name() != Some(file.as_os_str()) || file.extension().is_some_and(|x| x == "json") {
        return Err(format!("{}: not an image file of the queue", entry.file));
    }
    let path = queue.join(file);
    match std::fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() => Ok(path),
        _ => Err(format!("{}: image file missing", entry.file)),
    }
}

/// Writes the image `file` of `entry` into the inbox (`attachments::save_to_inbox`).
fn save_image(root: &Path, file: &Path, entry: &Image) -> Result<PathBuf, String> {
    let name = entry
        .name
        .as_deref()
        .filter(|n| !n.trim().is_empty())
        .unwrap_or(&entry.file);
    let bytes = std::fs::read(file).map_err(|e| format!("{}: {e}", entry.file))?;
    let attached = attachments::save_to_inbox(root, name, &bytes)?;
    // A failed conversion still wrote the original.
    if let Some(why) = &attached.warning {
        log::warn!("share queue: {name} not converted: {why}");
    }
    let first = attached
        .paths
        .first()
        .ok_or_else(|| format!("{name}: nothing written"))?;
    Ok(root.join(first))
}

/// The capture settings of the app settings in `config_dir`. Unreadable settings give the default
/// inbox and no template, so a shared text is still saved.
fn capture_config(config_dir: Option<&Path>) -> capture::Config {
    let settings = config_dir.and_then(|dir| {
        settings::read_settings(dir)
            .inspect_err(|e| log::warn!("share queue: settings not read: {e}"))
            .ok()
            .flatten()
    });
    capture::parse_config(settings.as_deref())
}

/// [`drain_with`] over the network and with the app settings.
pub fn drain(
    queue: &Path,
    root: &Path,
    app_data: &Path,
    config_dir: Option<&Path>,
    now: &DateTime<FixedOffset>,
) -> Result<Report, String> {
    let config = capture_config(config_dir);
    drain_with(queue, root, app_data, &config, now, &fetch::fetch)
}

/// Saves every readable entry of `queue` in the vault at `root` (its index is in `app_data`,
/// `config` names the capture inbox) and removes the entry afterwards. A URL that a link note
/// holds already gives that note and no second one. An entry, with its image file, is removed
/// only after its note or image is written, also when the page of a link could not be fetched
/// (the note then holds the URL and the shared title).
pub fn drain_with(
    queue: &Path,
    root: &Path,
    app_data: &Path,
    config: &capture::Config,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
) -> Result<Report, String> {
    let _run = RUN.lock().unwrap_or_else(|e| e.into_inner());
    let files = entry_files(queue);
    if files.is_empty() {
        return Ok(Vec::new());
    }
    let root = dunce::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let mut known = KnownUrls::load(&root, app_data);
    let mut report = Vec::new();
    for file in files {
        let name = file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let mut image = None;
        let outcome = std::fs::read_to_string(&file)
            .map_err(|e| format!("not readable: {e}"))
            .and_then(|text| parse(&text))
            .and_then(|entry| match entry {
                Entry::Link(link) => {
                    if let Some(existing) = known.find(&link.url) {
                        return Ok(Outcome::Existing(existing.to_path_buf()));
                    }
                    let (path, fetch_error) = save(&root, &link, now, fetcher)?;
                    if let Some(why) = fetch_error {
                        log::warn!("share queue: {name} saved without the page: {why}");
                    }
                    known.add(&link.url, path.clone());
                    Ok(Outcome::Saved(Kind::Link, path))
                }
                Entry::Text(text) => save_text(&root, config, &text, now)
                    .map(|path| Outcome::Saved(Kind::Text, path)),
                Entry::Image(entry) => {
                    let source = payload(queue, &entry)?;
                    let path = save_image(&root, &source, &entry)?;
                    image = Some(source);
                    Ok(Outcome::Saved(Kind::Image, path))
                }
            })
            .unwrap_or_else(Outcome::Skipped);
        if let Outcome::Skipped(why) = &outcome {
            log::warn!("share queue: {name} skipped: {why}");
        } else if let Err(e) = std::fs::remove_file(&file) {
            // The entry is read again: a link finds its note, a text or an image is saved twice.
            log::warn!("share queue: {name} not removed: {e}");
        } else if let Some(source) = image {
            // Only after its entry: an entry never stays without its image.
            if let Err(e) = std::fs::remove_file(&source) {
                log::warn!("share queue: image of {name} not removed: {e}");
            }
        }
        report.push((name, outcome));
    }
    Ok(report)
}

/// How many entries a run took out of the queue: those saved, and links a note held already.
pub fn saved_count(report: &Report) -> usize {
    report
        .iter()
        .filter(|(_, outcome)| !matches!(outcome, Outcome::Skipped(_)))
        .count()
}

/// The note the app opens after a run: the one of the last link or text entry that was saved or
/// found.
pub fn last_note(report: &Report) -> Option<&Path> {
    report.iter().rev().find_map(|(_, outcome)| match outcome {
        Outcome::Saved(Kind::Link | Kind::Text, path) | Outcome::Existing(path) => {
            Some(path.as_path())
        }
        Outcome::Saved(Kind::Image, _) | Outcome::Skipped(_) => None,
    })
}

#[cfg(test)]
mod tests;
