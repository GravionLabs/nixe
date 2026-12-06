//! The archive queue of the app (#925): the New Link dialog and the capture window save the note
//! at once ([`super::save_link`]) and hand the copies of `links.archive` (`html`, `screenshot`,
//! `pdf`) to this queue. One worker makes them, one link at a time, writes each file to
//! `.archive/` and then adds it to `archive` of the note, changing only that key.
//!
//! The state per note and format (`queued`, `done`, `unavailable` with the reason) is kept per
//! vault in the app data directory (`vault/<vault hash>/link-archive.json`) and sent to the
//! frontend as [`EVENT`]. Work that is still `queued` when the app quits is taken up again at the
//! next start ([`Queue::resume`]). A format that failed is `unavailable` and is not retried.

use std::collections::{BTreeMap, VecDeque};
use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value as Yaml};

use super::archive::{self, ARCHIVE_DIR};
use super::clip_impl::{archive_dir, write_archive_bytes, Deferred};
use super::fetch::{self, Fetcher};
use super::note;
use super::render::{Format, Renderer};
use super::url;
use crate::index::vault_hash;
use crate::vault::{frontmatter, meta::split_frontmatter};
use crate::write;

/// The event that carries a [`Changed`] to the frontend.
pub const EVENT: &str = "link-archive-changed";
/// The file of the states, in the folder of the vault below the app data directory.
pub const STATE_FILE: &str = "link-archive.json";
/// The reason of a note that is not where it was queued (renamed, moved or deleted).
pub const MOVED: &str = "the note was moved or deleted before the copy was made";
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
    /// Fetches the page for the HTML copy when the job does not hold it (after a restart).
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
            });
            entry.url = job.url.clone();
            entry.queued = queued;
            for format in &job.formats {
                entry.formats.insert(format.clone(), FormatState::Queued);
            }
        });
        self.push(job);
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
        if let Err(why) = note_in_place(job) {
            for format in &job.formats {
                self.set(job, format, Err(why.clone()));
            }
            return;
        }
        if job.formats.iter().any(|f| f == archive::HTML) {
            let copy = self.html_copy(job, worker.fetcher);
            let result = copy.and_then(|bytes| store(job, "html", bytes.as_bytes()));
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
                    if let Err(why) = add_reader(job, &html) {
                        log::warn!("link archive: {}: no reader text: {why}", job.note);
                    }
                }
                Err(e) => log::warn!("link archive: {}: no reader text: {e}", job.note),
            }
        }
        for (format, result) in rendered_page.files {
            let result = result
                .map_err(|e| e.to_string())
                .and_then(|bytes| store(job, format.extension(), &bytes));
            self.set(job, format.name(), result);
        }
    }

    /// The page as one HTML file; the page of the clip, else (after a restart) fetched again.
    fn html_copy(&self, job: &Job, fetcher: Fetcher) -> Result<String, String> {
        let html = match &job.html {
            Some(html) => html.clone(),
            None => {
                let page = fetcher(&job.url)?;
                fetch::decode(&page.bytes, page.content_type.as_deref())
            }
        };
        archive::inline_page(&html, &job.url, fetcher)
    }

    /// Records the outcome of one format, logs a failure and tells the frontend.
    fn set(&self, job: &Job, format: &str, result: Result<(), String>) {
        let state = match result {
            Ok(()) => FormatState::Done,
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

/// Writes the copy (temp file and rename), then names it in `archive` of the note. A note that
/// is not where it was gets no file; a frontmatter write that fails takes the file back.
fn store(job: &Job, extension: &str, bytes: &[u8]) -> Result<(), String> {
    let (path, _) = note_in_place(job)?;
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("the note has no name")?;
    let name = format!("{stem}.{extension}");
    let dir = archive_dir(&job.root, &path)?;
    let file = dir.join(&name);
    write_archive_bytes(&file, bytes)?;
    let entry = format!("{ARCHIVE_DIR}/{name}");
    add_to_archive(job, &path, &entry).inspect_err(|_| {
        let _ = std::fs::remove_file(&file);
    })
}

/// Adds `entry` to `archive` of the note; every other byte of the note stays. A note that
/// changed between the read and the write (an edit in the app) is read again.
fn add_to_archive(job: &Job, path: &Path, entry: &str) -> Result<(), String> {
    let write_root = write::write_root(Some(&job.root), None, path)?;
    let mut last = String::new();
    for _ in 0..WRITE_ATTEMPTS {
        let (_, text) = note_in_place(job)?;
        let mut files: Vec<String> =
            match frontmatter_of(&text).and_then(|m| m.get("archive").cloned()) {
                None | Some(Yaml::Null) => Vec::new(),
                Some(Yaml::Sequence(items)) => items
                    .iter()
                    .map(|i| i.as_str().map(str::to_string))
                    .collect::<Option<_>>()
                    .ok_or("archive of the note is not a list of file names")?,
                Some(_) => return Err("archive of the note is not a list".into()),
            };
        if files.iter().any(|f| f == entry) {
            return Ok(());
        }
        files.push(entry.to_string());
        let next = frontmatter::set_property(&text, "archive", &serde_json::json!(files))?;
        match write::replace_text_file(&write_root, path, &text, &next) {
            Ok(()) => return Ok(()),
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// The note with `text` as the body of `## Archive`, or `None` when that section holds text
/// already. A note without the heading gets it at the end.
fn with_reader(note: &str, text: &str) -> Option<String> {
    const HEADING: &str = "## Archive";
    let mut offset = 0;
    let mut in_front = note.starts_with("---");
    for (i, line) in note.split_inclusive('\n').enumerate() {
        let trimmed = line.trim_end();
        if i > 0 && in_front && trimmed == "---" {
            in_front = false;
        } else if !in_front && trimmed == HEADING {
            let rest = &note[offset + line.len()..];
            if !rest.trim().is_empty() {
                return None;
            }
            return Some(format!("{}{HEADING}\n\n{text}\n", &note[..offset]));
        }
        offset += line.len();
    }
    let sep = if note.ends_with('\n') { "" } else { "\n" };
    Some(format!("{note}{sep}\n{HEADING}\n\n{text}\n"))
}

/// Makes the reader text of the rendered page and writes it into `## Archive` while that is
/// still empty. A note that changed between the read and the write is read again.
fn add_reader(job: &Job, html: &str) -> Result<(), String> {
    let text = note::reader_markdown(html, &job.url)?;
    let (path, _) = note_in_place(job)?;
    let write_root = write::write_root(Some(&job.root), None, &path)?;
    let mut last = String::new();
    for _ in 0..WRITE_ATTEMPTS {
        let (_, current) = note_in_place(job)?;
        let Some(next) = with_reader(&current, &text) else {
            return Ok(());
        };
        match write::replace_text_file(&write_root, &path, &current, &next) {
            Ok(()) => return Ok(()),
            Err(e) => last = e,
        }
    }
    Err(last)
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
    fn an_empty_archive_heading_is_filled() {
        let note = "---\ntype: link\n---\n\n## Notes\n\nmine\n\n## Archive\n\n";
        let next = with_reader(note, "Body").unwrap();
        assert_eq!(
            next,
            "---\ntype: link\n---\n\n## Notes\n\nmine\n\n## Archive\n\nBody\n"
        );
        assert_eq!(with_reader(&next, "Other"), None);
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
}
