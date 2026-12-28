//! The archive queue of the app (#925): the New Link dialog and the capture window save the note
//! at once ([`super::save_link`]) and hand the copies of `links.archive` (`html`, `screenshot`,
//! `pdf`) to this queue. One worker makes them, one link at a time, writes each file to
//! `.archive/` and then adds it to `archive` of the note, changing only that key.
//!
//! The state per note and format (`queued`, `done`, `unavailable` with the reason) is kept per
//! vault in the app data directory (`vault/<vault hash>/link-archive.json`) and sent to the
//! frontend as [`EVENT`]. Work that is still `queued` when the app quits is taken up again at the
//! next start ([`Queue::resume`]). A format that failed is `unavailable` and is not retried.
//!
//! **Archive again** ([`Queue::again`], #927) queues the copies of a saved note once more. An old
//! copy is replaced by rename, only when the new one is complete; one that fails keeps the old
//! copy and stays `done`.
//!
//! Here: the public types, the [`Queue`] and what the app calls. In `queue/`: `jobs` (what is
//! queued and in which order), `worker` (makes the copies of one note), `state` (the state file and
//! the event) and `copies` (the files in `.archive/` and the change of the note).

mod copies;
mod jobs;
mod state;
#[cfg(test)]
mod tests;
mod worker;

use std::collections::{BTreeMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use super::clip_impl::Deferred;
use super::fetch::{self, Fetcher};
use super::render::{Format, Renderer};
use crate::index::vault_hash;

/// The event that carries a [`Changed`] to the frontend.
pub const EVENT: &str = "link-archive-changed";
/// The file of the states, in the folder of the vault below the app data directory.
pub const STATE_FILE: &str = "link-archive.json";
/// The reason of a note that is not where it was queued (renamed, moved or deleted).
pub const MOVED: &str = "the note was moved or deleted before the copy was made";
/// The format of the reader text under `## Archive`, beside those of `links.archive`.
pub const READER: &str = "reader";
/// The reason of a link to a PDF or an image whose address answers with a page now.
const WAS_FILE: &str = "the link is a file, but its address answers with a page now";
/// The reason of a page whose address answers with a PDF now.
const WAS_PAGE: &str = "the link is a page, but its address answers with a PDF now";

/// Where a format of a note stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum FormatState {
    Queued,
    Done,
    Unavailable { reason: String },
}

/// The archive of one note.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Normalized, as the note stores it.
    pub url: String,
    /// When the note was queued (ISO 8601); [`Queue::resume`] takes the oldest first.
    pub queued: String,
    pub formats: BTreeMap<String, FormatState>,
    /// The SHA-256 of the last PDF that the queue printed for the note. A PDF in `archive` with
    /// this content is the print of a page, not the file of a link to a PDF.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub print: Option<String>,
}

/// The payload of [`EVENT`]: every format of one note after a change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    /// The canonical vault root.
    pub root: String,
    /// Below the root, with `/`.
    pub note: String,
    pub formats: BTreeMap<String, FormatState>,
}

pub type Clock = Box<dyn Fn() -> DateTime<FixedOffset> + Send + Sync>;
pub type Notify = Box<dyn Fn(&Changed) + Send + Sync>;

/// What the worker makes the copies with.
pub struct Worker<'a> {
    /// Fetches the page when the job does not hold it (archive again, after a restart).
    pub fetcher: Fetcher<'a>,
    /// Without one (tests) a screenshot or PDF is `unavailable`.
    pub renderer: Option<&'a dyn Renderer>,
}

/// One note with the formats still to make.
#[derive(Debug, Clone)]
struct Job {
    root: PathBuf,
    note: String,
    url: String,
    formats: Vec<String>,
    html: Option<String>,
    /// Make the reader text from the rendered page (#928); not kept over a restart.
    reader: bool,
}

/// The queue of the app: one per process, its worker takes one note at a time.
pub struct Queue {
    app_data: PathBuf,
    jobs: Mutex<VecDeque<Job>>,
    wake: Condvar,
    /// Held while a state file is read and written.
    files: Mutex<()>,
    clock: Clock,
    notify: Notify,
}

/// `<app-data>/vault/<vault-hash>/link-archive.json` for the vault at `root` (canonical).
pub fn state_path(app_data: &Path, root: &Path) -> PathBuf {
    app_data
        .join("vault")
        .join(vault_hash(root))
        .join(STATE_FILE)
}

impl Queue {
    pub fn new(app_data: PathBuf, clock: Clock, notify: Notify) -> Self {
        Self {
            app_data,
            jobs: Mutex::new(VecDeque::new()),
            wake: Condvar::new(),
            files: Mutex::new(()),
            clock,
            notify,
        }
    }
}

/// Archives the link note `note` of the open vault again; returns the formats that were queued
/// (`reader` for the reader text), none when there is nothing to make.
#[tauri::command]
pub async fn archive_link_again(
    app: tauri::AppHandle,
    note: String,
) -> Result<Vec<String>, crate::command_error::CommandError> {
    use tauri::Manager;
    let root = crate::commands::files::vault_root_of(&app.state::<crate::AppState>())?;
    crate::command_error::blocking(move || {
        let queue = app
            .try_state::<std::sync::Arc<Queue>>()
            .ok_or("the archive queue is not running")?;
        let root = dunce::canonicalize(&root).map_err(|e| format!("{}: {e}", root.display()))?;
        queue.again(&root, &note)
    })
    .await
}

/// Creates the queue of the app, takes up what the last run left and starts its worker thread.
pub fn start(app: &tauri::AppHandle) -> Result<(), String> {
    use std::sync::Arc;
    use tauri::{Emitter, Manager};
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let emitter = app.clone();
    let queue = Arc::new(Queue::new(
        data,
        Box::new(|| chrono::Local::now().fixed_offset()),
        Box::new(move |changed| {
            let _ = emitter.emit(EVENT, changed);
        }),
    ));
    app.manage(queue.clone());
    let resumed = queue.resume();
    if resumed > 0 {
        log::info!("link archive: {resumed} notes taken up again");
    }
    let app = app.clone();
    std::thread::Builder::new()
        .name("link-archive".into())
        .spawn(move || {
            let renderer = super::render::AppRenderer::new(app);
            queue.work(&Worker {
                fetcher: &fetch::fetch,
                renderer: Some(&renderer),
            })
        })
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// The formats of every note of the vault at `root` that has an archive state, by the note below
/// the root: the initial read of the cards, which then follow [`EVENT`].
#[tauri::command]
pub fn link_archive_states(
    queue: tauri::State<'_, std::sync::Arc<Queue>>,
    access: tauri::State<'_, crate::access::Access>,
    root: String,
) -> Result<BTreeMap<String, BTreeMap<String, FormatState>>, crate::command_error::CommandError> {
    access.folder(std::path::Path::new(&root))?;
    let root = dunce::canonicalize(&root).map_err(|e| format!("{root}: {e}"))?;
    Ok(archive_states(&queue, &root))
}

fn archive_states(queue: &Queue, root: &Path) -> BTreeMap<String, BTreeMap<String, FormatState>> {
    queue
        .states(root)
        .into_iter()
        .map(|(note, entry)| (note, entry.formats))
        .collect()
}

/// Hands the copies of a saved note to the queue of the app. Without a queue (it did not start)
/// the note stays without copies and the result says so.
pub fn hand_over(app: &tauri::AppHandle, saved: &mut super::LinkSaved, deferred: Option<Deferred>) {
    use tauri::Manager;
    let Some(deferred) = deferred else {
        return;
    };
    match app.try_state::<std::sync::Arc<Queue>>() {
        Some(queue) => queue.enqueue(deferred),
        None => {
            log::warn!(
                "link archive: no queue; {} saved without copies",
                deferred.note
            );
            saved.archiving = false;
            saved.warning.get_or_insert_with(|| {
                "the archive queue is not running; saved without archive files".into()
            });
        }
    }
}
