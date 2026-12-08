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

use std::collections::{BTreeMap, VecDeque};
use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value as Yaml};

use super::archive::{self, ARCHIVE_DIR};
use super::cards::has_reader_text;
use super::clip_impl::{archive_dir, write_archive_bytes, Deferred};
use super::fetch::{self, Fetcher};
use super::manage::suffix_of;
use super::note;
use super::render::{Format, Renderer};
use super::url;
use crate::index::vault_hash;
use crate::scripts::sha256_hex;
use crate::vault::{config::Config, frontmatter, meta::split_frontmatter};
use crate::write;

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
/// How often a frontmatter write is tried again when the note changed in between.
const WRITE_ATTEMPTS: usize = 3;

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

/// The file of a vault.
#[derive(Debug, Default, Serialize, Deserialize)]
struct VaultState {
    /// Canonical.
    root: PathBuf,
    /// Keyed by the note below the root, with `/`.
    #[serde(default)]
    notes: BTreeMap<String, Entry>,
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

/// What the address of a job answers with.
enum Answer {
    Page(String),
    /// A PDF or an image, which is the page itself; `suffix` as in `<stem>.<suffix>`.
    File {
        bytes: Vec<u8>,
        suffix: String,
    },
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

    /// Queues the copies of a note that was just saved: every format is `queued` at once.
    pub fn enqueue(&self, deferred: Deferred) {
        let job = Job {
            root: deferred.root,
            note: deferred.note,
            url: deferred.url,
            formats: deferred.formats,
            html: deferred.html,
            reader: deferred.reader,
        };
        let queued = (self.clock)().to_rfc3339();
        self.update(&job.root, &job.note, |notes| {
            let entry = notes.entry(job.note.clone()).or_insert_with(|| Entry {
                url: job.url.clone(),
                queued: queued.clone(),
                formats: BTreeMap::new(),
                print: None,
            });
            entry.url = job.url.clone();
            entry.queued = queued;
            for format in &job.formats {
                entry.formats.insert(format.clone(), FormatState::Queued);
            }
        });
        self.push(job);
    }

    /// Archives the link note `note` (below the canonical `root`) again: queues the formats of
    /// `links.archive`, and the reader text when the note has none. Returns what it queued.
    pub fn again(&self, root: &Path, note: &str) -> Result<Vec<String>, String> {
        let plain = Path::new(note)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)));
        if !plain {
            return Err(format!("not a note of the vault: {note}"));
        }
        let path = root.join(note);
        write::write_root(Some(root), None, &path)?;
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{note}: {e}"))?;
        let url = frontmatter_of(&text)
            .and_then(|m| m.get("url").and_then(Yaml::as_str).map(url::normalize))
            .filter(|u| url::is_url(u))
            .ok_or_else(|| format!("{note} has no web address"))?;
        let mut formats = Config::load(root).links_archive();
        if !has_reader_text(&text) {
            formats.push(READER.into());
        }
        if !formats.is_empty() {
            self.enqueue(Deferred {
                root: root.to_path_buf(),
                note: note.to_string(),
                url,
                formats: formats.clone(),
                html: None,
                reader: false,
            });
        }
        Ok(formats)
    }

    /// Takes up the `queued` formats of every vault that an earlier run left, the oldest note
    /// first, and returns how many notes it queued.
    pub fn resume(&self) -> usize {
        let Ok(dirs) = std::fs::read_dir(self.app_data.join("vault")) else {
            return 0;
        };
        let mut jobs: Vec<(String, Job)> = Vec::new();
        let _files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        for dir in dirs.flatten() {
            let path = dir.path().join(STATE_FILE);
            let Some(state) = load(&path) else {
                continue;
            };
            for (note, entry) in state.notes {
                let formats: Vec<String> = entry
                    .formats
                    .iter()
                    .filter(|(_, s)| **s == FormatState::Queued)
                    .map(|(f, _)| f.clone())
                    .collect();
                if formats.is_empty() {
                    continue;
                }
                jobs.push((
                    entry.queued,
                    Job {
                        root: state.root.clone(),
                        note,
                        url: entry.url,
                        formats,
                        html: None,
                        reader: false,
                    },
                ));
            }
        }
        drop(_files);
        jobs.sort_by(|a, b| a.0.cmp(&b.0));
        let count = jobs.len();
        for (_, job) in jobs {
            log::info!("link archive: {} taken up again", job.note);
            self.push(job);
        }
        count
    }

    /// The states of the notes of the vault at `root` (canonical).
    pub fn states(&self, root: &Path) -> BTreeMap<String, Entry> {
        let _files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        load(&state_path(&self.app_data, root))
            .map(|s| s.notes)
            .unwrap_or_default()
    }

    /// Makes the copies of the next note; false when nothing is queued.
    #[cfg(test)]
    pub fn run_next(&self, worker: &Worker) -> bool {
        let job = self
            .jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pop_front();
        match job {
            Some(job) => {
                self.run(job, worker);
                true
            }
            None => false,
        }
    }

    /// Works until nothing is queued (tests drain the queue with it).
    #[cfg(test)]
    pub fn run_until_idle(&self, worker: &Worker) {
        while self.run_next(worker) {}
    }

    /// Waits for the next note and makes its copies; the loop of the worker thread.
    pub fn work(&self, worker: &Worker) -> ! {
        loop {
            let job = {
                let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    match jobs.pop_front() {
                        Some(job) => break job,
                        None => jobs = self.wake.wait(jobs).unwrap_or_else(|e| e.into_inner()),
                    }
                }
            };
            self.run(job, worker);
        }
    }

    fn push(&self, job: Job) {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push_back(job);
        self.wake.notify_one();
    }

    /// One note: a failure of any kind, also a panic, ends as `unavailable`, never as a stuck
    /// `queued`.
    fn run(&self, job: Job, worker: &Worker) {
        let outcome = panic::catch_unwind(AssertUnwindSafe(|| self.make(&job, worker)));
        if outcome.is_err() {
            log::error!("link archive: {}: the worker failed", job.note);
            let left: Vec<String> = self
                .states(&job.root)
                .get(&job.note)
                .map(|e| {
                    e.formats
                        .iter()
                        .filter(|(_, s)| **s == FormatState::Queued)
                        .map(|(f, _)| f.clone())
                        .collect()
                })
                .unwrap_or_default();
            for format in left {
                self.set(&job, &format, Err("the archive worker failed".into()));
            }
        }
    }

    fn make(&self, job: &Job, worker: &Worker) {
        // A note that is gone gets nothing: no fetch, no render, no file.
        // Nor does a page that does not answer: the webview would render its error page over the
        // old copy.
        let answer = note_in_place(job).and_then(|(path, text)| {
            let kind = link_kind(&text, |name| self.is_print(job, &path, name));
            answer(job, kind, worker.fetcher)
        });
        let html = match answer {
            Ok(Answer::Page(html)) => html,
            Ok(Answer::File { bytes, suffix }) => return self.keep_file(job, &suffix, &bytes),
            Err(why) => return self.fail(job, &why),
        };
        if job.formats.iter().any(|f| f == READER) {
            let result = note::reader_markdown(&html, &job.url)
                .and_then(|markdown| add_reader_text(job, &markdown));
            self.set(job, READER, result);
        }
        if job.formats.iter().any(|f| f == archive::HTML) {
            let result = archive::inline_page(&html, &job.url, worker.fetcher)
                .and_then(|copy| store(job, "html", copy.as_bytes()));
            self.set(job, archive::HTML, result);
        }
        let rendered: Vec<Format> = job
            .formats
            .iter()
            .filter_map(|f| Format::from_setting(f))
            .collect();
        if rendered.is_empty() && !job.reader {
            return;
        }
        let Some(renderer) = worker.renderer else {
            for format in rendered {
                let why = format!(
                    "the {} archive is made by the desktop app only",
                    format.name()
                );
                self.set(job, format.name(), Err(why));
            }
            return;
        };
        // The webview waits for the page at most 30 s, then for each format at most 60 s; the
        // DOM for the reader text comes from the same load.
        let rendered_page = renderer.render(&job.url, &rendered, job.reader);
        if let Some(dom) = rendered_page.dom {
            match dom {
                Ok(html) => {
                    if let Err(why) = note::reader_markdown(&html, &job.url)
                        .and_then(|markdown| add_reader_text(job, &markdown))
                    {
                        log::warn!("link archive: {}: no reader text: {why}", job.note);
                    }
                }
                Err(e) => log::warn!("link archive: {}: no reader text: {e}", job.note),
            }
        }
        for (format, result) in rendered_page.files {
            let result = result.map_err(|e| e.to_string()).and_then(|bytes| {
                store(job, format.extension(), &bytes)?;
                if matches!(format, Format::Pdf) {
                    self.record_print(job, &bytes);
                }
                Ok(())
            });
            self.set(job, format.name(), result);
        }
    }

    /// Remembers that the PDF `bytes` is the print of a page.
    fn record_print(&self, job: &Job, bytes: &[u8]) {
        let print = Some(sha256_hex(bytes));
        self.update(&job.root, &job.note, |notes| {
            if let Some(entry) = notes.get_mut(&job.note) {
                entry.print = print;
            }
        });
    }

    /// Whether the copy `entry` that the note at `path` lists was printed by the queue of this
    /// device. Told by the content, so it holds after the note was renamed.
    fn is_print(&self, job: &Job, path: &Path, entry: &str) -> bool {
        let Ok(bytes) = std::fs::read(path.with_file_name(entry)) else {
            return false;
        };
        let hash = sha256_hex(&bytes);
        self.states(&job.root)
            .values()
            .any(|e| e.print.as_ref() == Some(&hash))
    }

    /// No format of the job could be made.
    fn fail(&self, job: &Job, why: &str) {
        for format in &job.formats {
            self.set(job, format, Err(why.to_string()));
        }
    }

    /// The address is a PDF or an image: the file is the only copy, as in a clip, and the formats
    /// of a page do not apply.
    fn keep_file(&self, job: &Job, suffix: &str, bytes: &[u8]) {
        if let Err(why) = store(job, suffix, bytes) {
            return self.fail(job, &why);
        }
        self.update(&job.root, &job.note, |notes| {
            if let Some(entry) = notes.get_mut(&job.note) {
                entry.formats.retain(|f, _| !job.formats.contains(f));
            }
        });
    }

    /// Records the outcome of one format, logs a failure and tells the frontend. A format that
    /// failed but has an old copy is still `done`.
    fn set(&self, job: &Job, format: &str, result: Result<(), String>) {
        let state = match result {
            Ok(()) => FormatState::Done,
            Err(reason) if has_old_copy(job, format) => {
                log::warn!(
                    "link archive: {}: {format} kept as it was: {reason}",
                    job.note
                );
                FormatState::Done
            }
            Err(reason) => {
                log::warn!("link archive: {}: {format} unavailable: {reason}", job.note);
                FormatState::Unavailable { reason }
            }
        };
        let queued = (self.clock)().to_rfc3339();
        self.update(&job.root, &job.note, |notes| {
            let entry = notes.entry(job.note.clone()).or_insert_with(|| Entry {
                url: job.url.clone(),
                queued,
                formats: BTreeMap::new(),
                print: None,
            });
            entry.formats.insert(format.to_string(), state);
        });
    }

    /// Changes the state file of `root` and sends the entry of `note` to the frontend.
    fn update(&self, root: &Path, note: &str, change: impl FnOnce(&mut BTreeMap<String, Entry>)) {
        let formats = {
            let _files = self.files.lock().unwrap_or_else(|e| e.into_inner());
            let path = state_path(&self.app_data, root);
            let mut state = load(&path).unwrap_or_default();
            state.root = root.to_path_buf();
            change(&mut state.notes);
            if let Err(e) = save(&path, &state) {
                log::warn!("link archive: {}: {e}", path.display());
            }
            state
                .notes
                .get(note)
                .map(|e| e.formats.clone())
                .unwrap_or_default()
        };
        (self.notify)(&Changed {
            root: crate::path_to_string(root),
            note: note.to_string(),
            formats,
        });
    }
}

fn load(path: &Path) -> Option<VaultState> {
    let text = std::fs::read_to_string(path).ok()?;
    match serde_json::from_str(&text) {
        Ok(state) => Some(state),
        Err(e) => {
            log::warn!("link archive: {}: {e}; ignored", path.display());
            None
        }
    }
}

/// A temp file and a rename: a crash leaves the old or the new state, never half of one.
fn save(path: &Path, state: &VaultState) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.nixe-tmp");
    std::fs::write(&tmp, text)
        .and_then(|()| std::fs::rename(&tmp, path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            e.to_string()
        })
}

/// The frontmatter of a note as a mapping; `None` without one or when it is no mapping.
fn frontmatter_of(text: &str) -> Option<Mapping> {
    let (yaml, _) = split_frontmatter(text.strip_prefix('\u{feff}').unwrap_or(text))?;
    serde_yaml_ng::from_str(yaml).ok()
}

/// The note of the job, where it was queued and still holding its URL; else [`MOVED`].
fn note_in_place(job: &Job) -> Result<(PathBuf, String), String> {
    let path = job.root.join(&job.note);
    let text = std::fs::read_to_string(&path).map_err(|_| MOVED.to_string())?;
    let url =
        frontmatter_of(&text).and_then(|m| m.get("url").and_then(Yaml::as_str).map(url::normalize));
    if url.as_deref() != Some(job.url.as_str()) {
        return Err(MOVED.into());
    }
    Ok((path, text))
}

/// The page of the clip, else what the address answers with now.
fn answer(job: &Job, kind: LinkKind, fetcher: Fetcher) -> Result<Answer, String> {
    if let Some(html) = &job.html {
        return Ok(Answer::Page(html.clone()));
    }
    let page = fetcher(&job.url)?;
    if let Some(extension) = fetch::file_extension(page.content_type.as_deref()) {
        if page.bytes.len() as u64 > fetch::MAX_FILE_BYTES {
            return Err(format!(
                "the file is larger than {} MiB",
                fetch::MAX_FILE_BYTES / (1024 * 1024)
            ));
        }
        if extension == "pdf" && kind == LinkKind::Page {
            // It would replace the print, and the next print would then replace the file.
            return Err(WAS_PAGE.into());
        }
        return Ok(Answer::File {
            bytes: page.bytes,
            suffix: match extension {
                "pdf" => "pdf".into(),
                other => format!("file.{other}"),
            },
        });
    }
    if kind == LinkKind::File {
        return Err(WAS_FILE.into());
    }
    let html = fetch::decode(&page.bytes, page.content_type.as_deref());
    if html.trim().is_empty() {
        return Err("the page is empty".into());
    }
    Ok(Answer::Page(html))
}

/// The file names in `archive` of the note; an error when it is no list of them.
fn archive_list(text: &str) -> Result<Vec<String>, String> {
    match frontmatter_of(text).and_then(|m| m.get("archive").cloned()) {
        None | Some(Yaml::Null) => Ok(Vec::new()),
        Some(Yaml::Sequence(items)) => items
            .iter()
            .map(|i| i.as_str().map(str::to_string))
            .collect::<Option<_>>()
            .ok_or_else(|| "archive of the note is not a list of file names".into()),
        Some(_) => Err("archive of the note is not a list".into()),
    }
}

/// What the copies in `archive` of a note say about its address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LinkKind {
    Page,
    /// A PDF or an image.
    File,
    /// The note lists no copy.
    Unknown,
}

/// The kind of link the note `text` holds, from the copies it lists and never from its body, which
/// the user edits. A clipped file is the only copy of its note, so an HTML copy or a screenshot
/// means a page. A PDF alone counts as the file unless `is_print` knows it: a render must not
/// replace it.
fn link_kind(text: &str, is_print: impl Fn(&str) -> bool) -> LinkKind {
    let files = archive_list(text).unwrap_or_default();
    let suffixes: Vec<String> = files.iter().filter_map(|f| suffix_of(f)).collect();
    if suffixes.iter().any(|s| s.starts_with("file.")) {
        LinkKind::File
    } else if suffixes.iter().any(|s| s == "html" || s == "png") {
        LinkKind::Page
    } else if !suffixes.iter().any(|s| s == "pdf") {
        LinkKind::Unknown
    } else if files
        .iter()
        .filter(|f| suffix_of(f).as_deref() == Some("pdf"))
        .all(|f| is_print(f))
    {
        LinkKind::Page
    } else {
        LinkKind::File
    }
}

/// The name (in `.archive/`) of the copy `<name>.<suffix>` that the note lists; it may carry an
/// older name of the note.
fn listed_copy(text: &str, stem: &str, suffix: &str) -> Option<String> {
    let own = format!("{stem}.{suffix}");
    let names: Vec<String> = archive_list(text)
        .ok()?
        .into_iter()
        .filter_map(|entry| {
            let name = entry.strip_prefix(ARCHIVE_DIR)?.strip_prefix('/')?;
            let plain = !name.contains(['/', '\\']);
            let matches = name == own || suffix_of(&entry).as_deref() == Some(suffix);
            (plain && matches).then(|| name.to_string())
        })
        .collect();
    names
        .iter()
        .find(|name| **name == own)
        .or(names.first())
        .cloned()
}

fn stem_of(path: &Path) -> Result<&str, String> {
    path.file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "the note has no name".into())
}

/// Whether the note still has an earlier copy of `format` on this device.
fn has_old_copy(job: &Job, format: &str) -> bool {
    let Ok((path, text)) = note_in_place(job) else {
        return false;
    };
    let suffix = match (format, Format::from_setting(format)) {
        (READER, _) => return has_reader_text(&text),
        (archive::HTML, _) => "html",
        (_, Some(format)) => format.extension(),
        _ => return false,
    };
    let (Ok(stem), Some(dir)) = (stem_of(&path), path.parent()) else {
        return false;
    };
    listed_copy(&text, stem, suffix).is_some_and(|name| dir.join(ARCHIVE_DIR).join(name).is_file())
}

/// Stores the copy `<stem>.<suffix>` (temp file and rename). A copy the note lists is replaced in
/// place; else the file takes a free name, so that it never replaces the copy of another note, and
/// is named in `archive`. A note that is not where it was gets no file; a frontmatter write that
/// fails takes the new file back.
fn store(job: &Job, suffix: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("the copy is empty".into());
    }
    let (path, text) = note_in_place(job)?;
    let stem = stem_of(&path)?;
    let dir = archive_dir(&job.root, &path)?;
    let listed = listed_copy(&text, stem, suffix);
    if let Some(name) = &listed {
        // Listed under an older name of the note, which another note has now: it may be theirs.
        let other = name
            .strip_suffix(&format!(".{suffix}"))
            .filter(|s| *s != stem)
            .is_some_and(|s| path.with_file_name(format!("{s}.md")).exists());
        if !other {
            return write_archive_bytes(&dir.join(name), bytes);
        }
    }
    let name = std::iter::once(format!("{stem}.{suffix}"))
        .chain((2..).map(|n| format!("{stem} {n}.{suffix}")))
        .find(|name| !dir.join(name).exists())
        .ok_or("no free name for the copy")?;
    let file = dir.join(&name);
    write_archive_bytes(&file, bytes)?;
    let entry = format!("{ARCHIVE_DIR}/{name}");
    let replaces = listed.map(|name| format!("{ARCHIVE_DIR}/{name}"));
    add_to_archive(job, &entry, replaces.as_deref()).inspect_err(|_| {
        let _ = std::fs::remove_file(&file);
    })
}

/// Adds `entry` to `archive` of the note, in place of `replaces`.
fn add_to_archive(job: &Job, entry: &str, replaces: Option<&str>) -> Result<(), String> {
    edit_note(job, |text| {
        let mut files = archive_list(text)?;
        if files.iter().any(|f| f == entry) {
            return Ok(None);
        }
        files.retain(|f| Some(f.as_str()) != replaces);
        files.push(entry.to_string());
        frontmatter::set_property(text, "archive", &serde_json::json!(files)).map(Some)
    })
}

/// Writes the reader text under `## Archive` unless the note has got one meanwhile.
fn add_reader_text(job: &Job, markdown: &str) -> Result<(), String> {
    edit_note(job, |text| Ok(note::with_reader_text(text, markdown)))
}

/// Writes what `edit` makes of the note; `None` leaves it. A note that changed between the read
/// and the write (an edit in the app) is read again.
fn edit_note(
    job: &Job,
    edit: impl Fn(&str) -> Result<Option<String>, String>,
) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..WRITE_ATTEMPTS {
        let (path, text) = note_in_place(job)?;
        let Some(next) = edit(&text)? else {
            return Ok(());
        };
        let write_root = write::write_root(Some(&job.root), None, &path)?;
        match write::replace_text_file(&write_root, &path, &text, &next) {
            Ok(()) => return Ok(()),
            Err(e) => last = e,
        }
    }
    Err(last)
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
    root: String,
) -> Result<BTreeMap<String, BTreeMap<String, FormatState>>, crate::command_error::CommandError> {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::fetch::Page;
    use crate::links::render::{RenderError, Rendered};
    use crate::links::{save_link, ClipRequest};
    use crate::test_dir::TestDir;
    use std::cell::RefCell;
    use std::sync::Arc;

    const PAGE: &str = r#"<html><head><title>Page title</title></head><body><article><p>Hello there, this is a page with enough text to be an article.</p></article></body></html>"#;

    fn page(_: &str) -> Result<Page, String> {
        Ok(Page {
            bytes: PAGE.as_bytes().to_vec(),
            content_type: Some("text/html".into()),
        })
    }

    fn down(_: &str) -> Result<Page, String> {
        Err("network unreachable".into())
    }

    /// Answers every format with its name as bytes, except the formats in `unsupported`.
    struct FakeRenderer {
        unsupported: Vec<Format>,
        calls: RefCell<Vec<String>>,
        /// Runs before the answer: the user renames the note meanwhile.
        meanwhile: Box<dyn Fn()>,
        /// The DOM of the rendered page.
        dom: Option<String>,
    }

    impl FakeRenderer {
        fn new() -> Self {
            Self {
                unsupported: Vec::new(),
                calls: RefCell::new(Vec::new()),
                meanwhile: Box::new(|| {}),
                dom: None,
            }
        }
    }

    impl Renderer for FakeRenderer {
        fn render(&self, url: &str, formats: &[Format], dom: bool) -> Rendered {
            self.calls.borrow_mut().push(url.to_string());
            (self.meanwhile)();
            let files = formats
                .iter()
                .map(|f| {
                    let result = if self.unsupported.contains(f) {
                        Err(RenderError::Unsupported(format!(
                            "{} is not available on this platform yet",
                            f.name()
                        )))
                    } else {
                        Ok(f.name().as_bytes().to_vec())
                    };
                    (*f, result)
                })
                .collect();
            Rendered {
                files,
                dom: dom.then(|| self.dom.clone().ok_or(RenderError::Failed("no DOM".into()))),
            }
        }
    }

    /// A clock that counts the minutes from 09:00.
    fn clock() -> Clock {
        let tick = std::sync::atomic::AtomicI64::new(0);
        Box::new(move || {
            let n = tick.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            DateTime::parse_from_rfc3339("2026-12-04T09:00:00+01:00").unwrap()
                + chrono::Duration::minutes(n)
        })
    }

    struct Fixture {
        root: TestDir,
        data: PathBuf,
        queue: Queue,
        events: Arc<Mutex<Vec<Changed>>>,
    }

    fn fixture(archive: &str) -> Fixture {
        let root = TestDir::nested("nixe-link-queue-", "vault");
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        let config = format!(r#"{{"links":{{"archive":{archive}}}}}"#);
        std::fs::write(root.join(".nixe/config.json"), config).unwrap();
        let data = root.with_extension("data");
        let events = Arc::new(Mutex::new(Vec::new()));
        let seen = events.clone();
        let queue = Queue::new(
            data.clone(),
            clock(),
            Box::new(move |c| seen.lock().unwrap().push(c.clone())),
        );
        Fixture {
            root,
            data,
            queue,
            events,
        }
    }

    impl Fixture {
        /// Saves `url` like the New Link dialog and queues its copies.
        fn save(&self, url: &str) -> PathBuf {
            let now = DateTime::parse_from_rfc3339("2026-12-04T09:00:00+01:00").unwrap();
            let request = ClipRequest {
                url: url.into(),
                ..ClipRequest::default()
            };
            let (saved, deferred) =
                save_link(&self.root, &self.data, request, &now, &page).unwrap();
            assert!(saved.archiving);
            self.queue.enqueue(deferred.unwrap());
            PathBuf::from(saved.path)
        }

        fn state(&self, note: &str) -> BTreeMap<String, FormatState> {
            self.queue.states(&self.root)[note].formats.clone()
        }
    }

    fn unavailable(reason: &str) -> FormatState {
        FormatState::Unavailable {
            reason: reason.into(),
        }
    }

    #[test]
    fn the_note_is_saved_first_and_the_copies_come_from_the_queue() {
        let f = fixture(r#"["html","screenshot"]"#);
        let note = f.save("https://example.com/a");
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(!text.contains("archive:"), "{text}");
        assert!(!f.root.join("Links/.archive").exists());
        let queued = BTreeMap::from([
            ("html".to_string(), FormatState::Queued),
            ("screenshot".to_string(), FormatState::Queued),
        ]);
        assert_eq!(f.state("Links/Page title.md"), queued);

        let renderer = FakeRenderer::new();
        f.queue.run_until_idle(&Worker {
            fetcher: &down,
            renderer: Some(&renderer),
        });
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(
            text.contains("archive:\n  - .archive/Page title.html\n  - .archive/Page title.png\n"),
            "{text}"
        );
        assert!(text.contains("## Notes"), "{text}");
        let html = std::fs::read_to_string(f.root.join("Links/.archive/Page title.html")).unwrap();
        assert!(html.contains("Hello there"), "{html}");
        let png = std::fs::read(f.root.join("Links/.archive/Page title.png")).unwrap();
        assert_eq!(png, b"screenshot");
        assert_eq!(*renderer.calls.borrow(), vec!["https://example.com/a"]);
        let done = BTreeMap::from([
            ("html".to_string(), FormatState::Done),
            ("screenshot".to_string(), FormatState::Done),
        ]);
        assert_eq!(f.state("Links/Page title.md"), done);
        let events = f.events.lock().unwrap();
        assert_eq!(events.len(), 3, "{events:?}");
        assert_eq!(events[2].note, "Links/Page title.md");
        assert_eq!(events[2].formats, done);
        assert_eq!(events[2].root, crate::path_to_string(&f.root));
    }

    #[test]
    fn a_format_the_platform_cannot_make_is_unavailable_with_its_reason() {
        let f = fixture(r#"["screenshot","pdf"]"#);
        let note = f.save("https://example.com/a");
        let mut renderer = FakeRenderer::new();
        renderer.unsupported = vec![Format::Pdf];
        f.queue.run_until_idle(&Worker {
            fetcher: &down,
            renderer: Some(&renderer),
        });
        let state = f.state("Links/Page title.md");
        assert_eq!(state["screenshot"], FormatState::Done);
        assert_eq!(
            state["pdf"],
            unavailable("pdf is not available on this platform yet")
        );
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(text.contains("  - .archive/Page title.png\n"), "{text}");
        assert!(!text.contains(".pdf"), "{text}");
        assert!(!f.root.join("Links/.archive/Page title.pdf").exists());
    }

    #[test]
    fn a_failed_snapshot_is_unavailable_with_its_reason_and_the_note_stays() {
        struct NoSnapshot;
        impl Renderer for NoSnapshot {
            fn render(&self, _: &str, formats: &[Format], _: bool) -> Rendered {
                let failed = || Err(RenderError::Failed("the snapshot is empty".into()));
                Rendered {
                    files: formats.iter().map(|f| (*f, failed())).collect(),
                    dom: None,
                }
            }
        }
        let f = fixture(r#"["screenshot"]"#);
        let note = f.save("https://example.com/a");
        let before = std::fs::read_to_string(&note).unwrap();
        f.queue.run_until_idle(&Worker {
            fetcher: &down,
            renderer: Some(&NoSnapshot),
        });
        assert_eq!(
            f.state("Links/Page title.md")["screenshot"],
            unavailable("the snapshot is empty")
        );
        assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
        assert!(!f.root.join("Links/.archive/Page title.png").exists());
    }

    #[test]
    fn a_note_renamed_while_queued_gets_no_copy_under_the_old_name() {
        let f = fixture(r#"["html","screenshot"]"#);
        let note = f.save("https://example.com/a");
        let renamed = note.with_file_name("Renamed.md");
        std::fs::rename(&note, &renamed).unwrap();
        let renderer = FakeRenderer::new();
        f.queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: Some(&renderer),
        });
        assert!(renderer.calls.borrow().is_empty());
        assert!(!note.exists());
        assert!(!f.root.join("Links/.archive").exists());
        let text = std::fs::read_to_string(&renamed).unwrap();
        assert!(!text.contains("archive:"), "{text}");
        let state = f.state("Links/Page title.md");
        assert_eq!(state["html"], unavailable(MOVED));
        assert_eq!(state["screenshot"], unavailable(MOVED));
    }

    #[test]
    fn a_note_renamed_during_the_render_gets_no_file_and_no_entry() {
        let f = fixture(r#"["screenshot"]"#);
        let note = f.save("https://example.com/a");
        let mut renderer = FakeRenderer::new();
        let (from, to) = (note.clone(), note.with_file_name("Renamed.md"));
        renderer.meanwhile = Box::new(move || std::fs::rename(&from, &to).unwrap());
        f.queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: Some(&renderer),
        });
        assert!(!f.root.join("Links/.archive/Page title.png").exists());
        assert_eq!(
            f.state("Links/Page title.md")["screenshot"],
            unavailable(MOVED)
        );
    }

    #[test]
    fn a_queued_note_is_finished_after_a_restart() {
        let f = fixture(r#"["html"]"#);
        let note = f.save("https://example.com/a");
        // The app quits before the worker got to it.
        drop(f.queue);
        let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
        assert_eq!(queue.resume(), 1);
        queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: None,
        });
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(text.contains("  - .archive/Page title.html\n"), "{text}");
        assert!(f.root.join("Links/.archive/Page title.html").exists());
        assert_eq!(
            queue.states(&f.root)["Links/Page title.md"].formats["html"],
            FormatState::Done
        );
        // Nothing is left for the next start.
        let again = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
        assert_eq!(again.resume(), 0);
    }

    #[test]
    fn resume_takes_the_oldest_note_first_and_skips_finished_ones() {
        let f = fixture(r#"["html"]"#);
        let a = f.save("https://example.com/a");
        let b_root = f.root.join("Links/B.md");
        std::fs::copy(&a, &b_root).unwrap();
        let text = std::fs::read_to_string(&b_root)
            .unwrap()
            .replace("https://example.com/a", "https://example.com/b");
        std::fs::write(&b_root, text).unwrap();
        f.queue.enqueue(Deferred {
            root: f.root.to_path_buf(),
            note: "Links/B.md".into(),
            url: "https://example.com/b".into(),
            formats: vec!["html".into()],
            html: None,
            reader: false,
        });
        drop(f.queue);
        let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
        assert_eq!(queue.resume(), 2);
        let order = RefCell::new(Vec::new());
        let fetcher = |u: &str| {
            order.borrow_mut().push(u.to_string());
            page(u)
        };
        queue.run_until_idle(&Worker {
            fetcher: &fetcher,
            renderer: None,
        });
        assert_eq!(
            order.borrow()[..2],
            ["https://example.com/a", "https://example.com/b"]
        );
    }

    #[test]
    fn a_failed_fetch_after_a_restart_is_unavailable_and_not_retried() {
        let f = fixture(r#"["html"]"#);
        f.save("https://example.com/a");
        drop(f.queue);
        let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
        queue.resume();
        queue.run_until_idle(&Worker {
            fetcher: &down,
            renderer: None,
        });
        assert_eq!(
            queue.states(&f.root)["Links/Page title.md"].formats["html"],
            unavailable("network unreachable")
        );
        assert_eq!(queue.resume(), 0);
    }

    #[test]
    fn without_a_renderer_screenshot_and_pdf_are_unavailable() {
        let f = fixture(r#"["pdf"]"#);
        f.save("https://example.com/a");
        f.queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: None,
        });
        assert_eq!(
            f.state("Links/Page title.md")["pdf"],
            unavailable("the pdf archive is made by the desktop app only")
        );
    }

    #[test]
    fn a_failing_frontmatter_write_is_unavailable_and_takes_the_file_back() {
        let f = fixture(r#"["html"]"#);
        let note = f.save("https://example.com/a");
        let text = std::fs::read_to_string(&note)
            .unwrap()
            .replace("type: link\n", "type: link\narchive: by hand\n");
        std::fs::write(&note, &text).unwrap();
        f.queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: None,
        });
        assert_eq!(
            f.state("Links/Page title.md")["html"],
            unavailable("archive of the note is not a list")
        );
        assert_eq!(std::fs::read_to_string(&note).unwrap(), text);
        assert!(!f.root.join("Links/.archive/Page title.html").exists());
    }

    #[test]
    fn only_archive_changes_and_an_edit_of_the_user_stays() {
        let f = fixture(r#"["html"]"#);
        let note = f.save("https://example.com/a");
        let text = std::fs::read_to_string(&note)
            .unwrap()
            .replace("status: unread", "status: read # by hand")
            .replace("## Notes\n", "## Notes\n\nMy own words.\n");
        std::fs::write(&note, &text).unwrap();
        f.queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: None,
        });
        let after = std::fs::read_to_string(&note).unwrap();
        assert!(after.contains("status: read # by hand"), "{after}");
        assert!(after.contains("My own words."), "{after}");
        let without = after.replace("archive:\n  - .archive/Page title.html\n", "");
        assert_eq!(without, text);
    }

    #[test]
    fn the_states_are_kept_per_vault_in_the_app_data_directory() {
        let f = fixture(r#"["html"]"#);
        f.save("https://example.com/a");
        let path = state_path(&f.data, &f.root);
        assert!(path.ends_with(format!("vault/{}/link-archive.json", vault_hash(&f.root))));
        let json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(
            json["notes"]["Links/Page title.md"],
            serde_json::json!({
                "url": "https://example.com/a",
                "queued": "2026-12-04T09:00:00+01:00",
                "formats": {"html": {"state": "queued"}},
            })
        );
    }

    #[test]
    fn the_command_lists_the_formats_per_note() {
        let f = fixture(r#"["html"]"#);
        f.save("https://example.com/a");
        let states = archive_states(&f.queue, &f.root);
        assert_eq!(states.len(), 1);
        assert_eq!(states["Links/Page title.md"]["html"], FormatState::Queued);
    }

    #[test]
    fn a_panic_of_the_worker_ends_as_unavailable() {
        struct Panics;
        impl Renderer for Panics {
            fn render(&self, _: &str, _: &[Format], _: bool) -> Rendered {
                panic!("webview gone")
            }
        }
        let f = fixture(r#"["screenshot"]"#);
        f.save("https://example.com/a");
        f.queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: Some(&Panics),
        });
        assert_eq!(
            f.state("Links/Page title.md")["screenshot"],
            unavailable("the archive worker failed")
        );
    }

    /// A page whose article is made by a script: the fetched HTML has none.
    fn shell(_: &str) -> Result<Page, String> {
        Ok(Page {
            bytes: br#"<html><head><title>Shell</title></head><body><div id="app"></div></body></html>"#.to_vec(),
            content_type: Some("text/html".into()),
        })
    }

    const RENDERED: &str = r#"<html><head><title>Shell</title></head><body><div id="app"><article><h1>Made by a script</h1><p>This article was inserted by a script after the page loaded, with enough words to be readable.</p><p>A second paragraph keeps the reader text above the threshold of the extraction.</p></article></div></body></html>"#;

    fn save_shell(f: &Fixture) -> PathBuf {
        let now = DateTime::parse_from_rfc3339("2026-12-04T09:00:00+01:00").unwrap();
        let request = ClipRequest {
            url: "https://example.com/spa".into(),
            ..ClipRequest::default()
        };
        let (saved, deferred) = save_link(&f.root, &f.data, request, &now, &shell).unwrap();
        f.queue.enqueue(deferred.unwrap());
        PathBuf::from(saved.path)
    }

    #[test]
    fn a_page_without_reader_text_gets_it_from_the_rendered_page() {
        let f = fixture("[]");
        let note = save_shell(&f);
        assert!(!std::fs::read_to_string(&note)
            .unwrap()
            .contains("## Archive"));
        let mut renderer = FakeRenderer::new();
        renderer.dom = Some(RENDERED.into());
        f.queue.run_until_idle(&Worker {
            fetcher: &shell,
            renderer: Some(&renderer),
        });
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(text.contains("## Archive\n\n"), "{text}");
        assert!(text.contains("inserted by a script"), "{text}");
        assert_eq!(renderer.calls.borrow().len(), 1);
    }

    #[test]
    fn the_reader_text_is_written_only_while_the_archive_is_empty() {
        let f = fixture("[]");
        let note = save_shell(&f);
        let mut text = std::fs::read_to_string(&note).unwrap();
        text.push_str("\n## Archive\n\nWritten by hand.\n");
        std::fs::write(&note, &text).unwrap();
        let mut renderer = FakeRenderer::new();
        renderer.dom = Some(RENDERED.into());
        f.queue.run_until_idle(&Worker {
            fetcher: &shell,
            renderer: Some(&renderer),
        });
        assert_eq!(std::fs::read_to_string(&note).unwrap(), text);
    }

    #[test]
    fn a_page_that_stays_empty_keeps_its_note() {
        let f = fixture("[]");
        let note = save_shell(&f);
        let before = std::fs::read_to_string(&note).unwrap();
        let mut renderer = FakeRenderer::new();
        renderer.dom = Some("<html><body></body></html>".into());
        f.queue.run_until_idle(&Worker {
            fetcher: &shell,
            renderer: Some(&renderer),
        });
        assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
    }

    const GONE: &str = "http status: 404";

    fn gone(_: &str) -> Result<Page, String> {
        Err(GONE.into())
    }

    fn pdf(_: &str) -> Result<Page, String> {
        Ok(Page {
            bytes: b"%PDF new".to_vec(),
            content_type: Some("application/pdf".into()),
        })
    }

    const OLD_NOTE: &str = "Links/Old.md";

    /// A saved link with the given `archive` files, each with the text `old`, and the body.
    fn old_note(f: &Fixture, archive: &[&str], body: &str) -> PathBuf {
        let dir = f.root.join("Links/.archive");
        std::fs::create_dir_all(&dir).unwrap();
        let mut text = String::from("---\ntype: link\nurl: https://example.com/a\n");
        if !archive.is_empty() {
            text.push_str("archive:\n");
        }
        for name in archive {
            std::fs::write(dir.join(name), "old").unwrap();
            text.push_str(&format!("  - .archive/{name}\n"));
        }
        text.push_str(&format!("---\n\n{body}"));
        let path = f.root.join(OLD_NOTE);
        std::fs::write(&path, text).unwrap();
        path
    }

    fn copy(f: &Fixture, name: &str) -> String {
        std::fs::read_to_string(f.root.join("Links/.archive").join(name)).unwrap()
    }

    /// The names in `.archive/`, sorted: also shows a temp file that stayed.
    fn copies(f: &Fixture) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(f.root.join("Links/.archive"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn again(f: &Fixture, fetcher: Fetcher, renderer: &dyn Renderer) -> Vec<String> {
        let formats = f.queue.again(&f.root, OLD_NOTE).unwrap();
        f.queue.run_until_idle(&Worker {
            fetcher,
            renderer: Some(renderer),
        });
        formats
    }

    #[test]
    fn again_of_a_page_that_is_gone_keeps_every_copy_and_the_reader_text() {
        let f = fixture(r#"["html","screenshot","pdf"]"#);
        let body = "## Notes\n\nMine.\n\n## Archive\n\nThe old text.\n";
        let note = old_note(&f, &["Old.html", "Old.png"], body);
        let before = std::fs::read_to_string(&note).unwrap();
        let renderer = FakeRenderer::new();
        assert_eq!(again(&f, &gone, &renderer), ["html", "screenshot", "pdf"]);
        assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
        assert_eq!(copy(&f, "Old.html"), "old");
        assert_eq!(copy(&f, "Old.png"), "old");
        assert_eq!(copies(&f), ["Old.html", "Old.png"]);
        // The webview would have made a screenshot of the error page.
        assert!(renderer.calls.borrow().is_empty());
        let state = f.state(OLD_NOTE);
        assert_eq!(state["html"], FormatState::Done);
        assert_eq!(state["screenshot"], FormatState::Done);
        assert_eq!(state["pdf"], unavailable(GONE));
    }

    #[test]
    fn again_after_a_restart_keeps_the_copies_of_a_page_that_is_gone() {
        let f = fixture(r#"["screenshot"]"#);
        old_note(&f, &["Old.png"], "## Archive\n\nText.\n");
        f.queue.again(&f.root, OLD_NOTE).unwrap();
        let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
        assert_eq!(queue.resume(), 1);
        queue.run_until_idle(&Worker {
            fetcher: &gone,
            renderer: Some(&FakeRenderer::new()),
        });
        assert_eq!(copy(&f, "Old.png"), "old");
        assert_eq!(f.state(OLD_NOTE)["screenshot"], FormatState::Done);
    }

    #[test]
    fn again_makes_the_copies_and_the_reader_text_of_a_link_without_them() {
        let f = fixture(r#"["html","screenshot"]"#);
        let note = old_note(&f, &[], "## Notes\n\nMine.\n");
        let highlight = f.root.join(".nixe/highlights/h1.md");
        std::fs::create_dir_all(highlight.parent().unwrap()).unwrap();
        std::fs::write(&highlight, "highlight").unwrap();
        let formats = again(&f, &page, &FakeRenderer::new());
        assert_eq!(formats, ["html", "screenshot", "reader"]);
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(
            text.contains("archive:\n  - .archive/Old.html\n  - .archive/Old.png\n"),
            "{text}"
        );
        assert!(
            text.contains("## Notes\n\nMine.\n\n## Archive\n\nHello there"),
            "{text}"
        );
        assert!(copy(&f, "Old.html").contains("Hello there"));
        assert_eq!(copy(&f, "Old.png"), "screenshot");
        assert!(f.state(OLD_NOTE).values().all(|s| *s == FormatState::Done));
        assert_eq!(std::fs::read_to_string(&highlight).unwrap(), "highlight");
    }

    #[test]
    fn again_replaces_the_copies_and_leaves_the_note_as_it_is() {
        let f = fixture(r#"["html","screenshot"]"#);
        let body = "## Notes\n\nMine.\n\n## Archive\n\nThe old text.\n";
        // The HTML copy still has an older name of the note.
        let note = old_note(&f, &["Before.html", "Old.file.png", "Old.png"], body);
        let before = std::fs::read_to_string(&note).unwrap();
        let renderer = FakeRenderer::new();
        f.queue.again(&f.root, OLD_NOTE).unwrap();
        // Not a file link for this test: the job holds its page.
        f.queue.jobs.lock().unwrap()[0].html = Some(PAGE.into());
        f.queue.run_until_idle(&Worker {
            fetcher: &down,
            renderer: Some(&renderer),
        });
        assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
        assert!(copy(&f, "Before.html").contains("Hello there"));
        assert_eq!(copy(&f, "Old.png"), "screenshot");
        assert_eq!(copy(&f, "Old.file.png"), "old");
        assert_eq!(copies(&f), ["Before.html", "Old.file.png", "Old.png"]);
    }

    #[test]
    fn again_with_a_format_that_fails_keeps_its_old_copy() {
        let f = fixture(r#"["screenshot","pdf"]"#);
        old_note(&f, &["Old.png", "Old.pdf"], "## Archive\n\nText.\n");
        let mut renderer = FakeRenderer::new();
        renderer.unsupported = vec![Format::Pdf];
        again(&f, &page, &renderer);
        assert_eq!(copy(&f, "Old.png"), "screenshot");
        assert_eq!(copy(&f, "Old.pdf"), "old");
        assert_eq!(f.state(OLD_NOTE)["pdf"], FormatState::Done);
    }

    #[test]
    fn again_never_writes_over_the_copy_of_another_note() {
        let f = fixture(r#"["html"]"#);
        let note = old_note(&f, &[], "## Archive\n\nText.\n");
        // `Other.md` was called `Old.md` when it was clipped.
        std::fs::write(f.root.join("Links/.archive/Old.html"), "of another").unwrap();
        again(&f, &page, &FakeRenderer::new());
        assert_eq!(copy(&f, "Old.html"), "of another");
        assert!(copy(&f, "Old 2.html").contains("Hello there"));
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(text.contains("  - .archive/Old 2.html\n"), "{text}");
    }

    #[test]
    fn again_leaves_a_copy_under_a_name_that_another_note_took() {
        let f = fixture(r#"["html"]"#);
        let note = old_note(&f, &["Before.html"], "## Archive\n\nText.\n");
        std::fs::write(f.root.join("Links/Before.md"), "").unwrap();
        again(&f, &page, &FakeRenderer::new());
        assert_eq!(copy(&f, "Before.html"), "old");
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(text.contains("archive:\n  - .archive/Old.html\n"), "{text}");
        assert!(!text.contains("Before.html"), "{text}");
    }

    #[test]
    fn again_of_a_pdf_link_keeps_the_file_and_makes_no_print_of_it() {
        let f = fixture(r#"["html","pdf"]"#);
        let body = "## Notes\n\n## Archive\n\n\n";
        let note = old_note(&f, &["Old.pdf"], body);
        let before = std::fs::read_to_string(&note).unwrap();
        let renderer = FakeRenderer::new();
        again(&f, &pdf, &renderer);
        assert_eq!(copy(&f, "Old.pdf"), "%PDF new");
        assert!(f.state(OLD_NOTE).is_empty());
        // A sign-in page under the address of the file.
        again(&f, &page, &renderer);
        assert_eq!(copy(&f, "Old.pdf"), "%PDF new");
        assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
        assert_eq!(f.state(OLD_NOTE)["html"], unavailable(WAS_FILE));
        assert!(renderer.calls.borrow().is_empty());
    }

    #[test]
    fn again_never_prints_over_a_clipped_pdf_whose_note_has_text() {
        let f = fixture(r#"["html","screenshot","pdf"]"#);
        let body = "## Notes\n\n## Archive\n\n## Thoughts\n\nMine.\n";
        let note = old_note(&f, &["Old.pdf"], body);
        let before = std::fs::read_to_string(&note).unwrap();
        let renderer = FakeRenderer::new();
        // Twice: the first attempt must not make the note look like a page.
        for _ in 0..2 {
            again(&f, &page, &renderer);
            assert_eq!(copy(&f, "Old.pdf"), "old");
            assert_eq!(copies(&f), ["Old.pdf"]);
            assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
        }
        assert!(renderer.calls.borrow().is_empty());
        assert_eq!(f.state(OLD_NOTE)["html"], unavailable(WAS_FILE));
    }

    #[test]
    fn again_of_a_page_with_a_print_and_a_cleared_archive_makes_everything() {
        for other in ["Old.html", "Old.png"] {
            let f = fixture(r#"["html","pdf"]"#);
            let note = old_note(&f, &[other, "Old.pdf"], "## Notes\n\n## Archive\n");
            let formats = again(&f, &page, &FakeRenderer::new());
            assert_eq!(formats, ["html", "pdf", "reader"]);
            assert_eq!(copy(&f, "Old.pdf"), "pdf");
            assert!(copy(&f, "Old.html").contains("Hello there"));
            let text = std::fs::read_to_string(&note).unwrap();
            assert!(text.contains("## Archive\n\nHello there"), "{text}");
            assert!(f.state(OLD_NOTE).values().all(|s| *s == FormatState::Done));
        }
    }

    #[test]
    fn again_knows_the_only_pdf_as_a_print_of_the_queue() {
        let f = fixture(r#"["pdf"]"#);
        let note = old_note(&f, &[], "## Notes\n\n## Archive\n\nText.\n");
        let renderer = FakeRenderer::new();
        again(&f, &page, &renderer);
        let text = std::fs::read_to_string(&note).unwrap();
        // The user clears the reader text; the note gets it again beside a new print.
        std::fs::write(&note, text.replace("Text.\n", "")).unwrap();
        assert_eq!(again(&f, &page, &renderer), ["pdf", "reader"]);
        assert_eq!(renderer.calls.borrow().len(), 2);
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(text.contains("## Archive\n\nHello there"), "{text}");
        // Another PDF under the same name is not the print.
        std::fs::write(f.root.join("Links/.archive/Old.pdf"), "by hand").unwrap();
        again(&f, &page, &renderer);
        assert_eq!(copy(&f, "Old.pdf"), "by hand");
        assert_eq!(renderer.calls.borrow().len(), 2);
    }

    #[test]
    fn again_of_a_page_whose_address_is_a_pdf_now_keeps_the_print() {
        let f = fixture(r#"["html","pdf"]"#);
        old_note(&f, &["Old.html", "Old.pdf"], "## Archive\n\nText.\n");
        again(&f, &pdf, &FakeRenderer::new());
        assert_eq!(copy(&f, "Old.html"), "old");
        assert_eq!(copy(&f, "Old.pdf"), "old");
    }

    #[test]
    fn again_with_a_page_without_text_leaves_the_note() {
        let f = fixture("[]");
        let note = old_note(&f, &[], "## Notes\n\n## Archive\n");
        let before = std::fs::read_to_string(&note).unwrap();
        let empty = |_: &str| {
            Ok(Page {
                bytes: b"<html><body></body></html>".to_vec(),
                content_type: Some("text/html".into()),
            })
        };
        assert_eq!(again(&f, &empty, &FakeRenderer::new()), ["reader"]);
        assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
        assert!(matches!(
            f.state(OLD_NOTE)["reader"],
            FormatState::Unavailable { .. }
        ));
    }

    #[test]
    fn again_does_not_replace_reader_text_written_while_queued() {
        let f = fixture("[]");
        let note = old_note(&f, &[], "## Notes\n");
        f.queue.again(&f.root, OLD_NOTE).unwrap();
        let text = std::fs::read_to_string(&note).unwrap() + "\n## Archive\n\nBy hand.\n";
        std::fs::write(&note, &text).unwrap();
        f.queue.run_until_idle(&Worker {
            fetcher: &page,
            renderer: None,
        });
        assert_eq!(std::fs::read_to_string(&note).unwrap(), text);
        assert_eq!(f.state(OLD_NOTE)["reader"], FormatState::Done);
    }

    #[test]
    fn again_queues_nothing_without_work_and_refuses_what_is_no_link() {
        let f = fixture("[]");
        let note = old_note(&f, &[], "## Archive\n\nText.\n");
        assert_eq!(f.queue.again(&f.root, OLD_NOTE), Ok(Vec::new()));
        assert!(f.queue.states(&f.root).is_empty());
        assert!(f.queue.again(&f.root, "../Old.md").is_err());
        assert!(f.queue.again(&f.root, "Links/None.md").is_err());
        std::fs::write(&note, "---\nurl: file:///etc/passwd\n---\n").unwrap();
        assert_eq!(
            f.queue.again(&f.root, OLD_NOTE),
            Err("Links/Old.md has no web address".into())
        );
    }
}
