//! Tauri side of the index: one vault at a time, scanned on a background thread.

use crate::command_error::CommandError;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use std::time::Duration;

use notify::RecursiveMode;
use tauri::{AppHandle, Emitter, Manager, State};

use super::watch::{follow_batch, rescan, VaultChange};
use crate::watcher::{self, Batch, Watch};

use super::graph::{self, VaultGraph};
use super::health;
use super::mind_map::{self, MindMap, Start};
use super::read::{self, IndexStatus, UnlinkedMention};
use super::reader::Reader;
use super::search;
use super::tasks::{self, TaskFilter, TaskRow};
use super::{
    index_path, open, scan, Backlink, NoteRecord, NoteSummary, RelatedNote, SearchHit, TagCount,
};
use crate::access::Access;
use crate::links::dead::{self, DeadLink};
use crate::AppState;

/// Event carrying the `IndexStatus` whenever it changes.
pub const INDEX_EVENT: &str = "index-status";
/// Event carrying the `VaultChange`s of one debounced batch, after the index applied them.
pub const VAULT_CHANGED_EVENT: &str = "vault-changed";
/// Event carrying the `VaultChange`s a scan found after events were lost or could not be applied.
/// The list may be incomplete, so the frontend also reloads the tree and the open tabs.
pub const VAULT_RESCANNED_EVENT: &str = "vault-rescanned";

#[derive(Default)]
pub struct IndexState {
    pub(super) db: Mutex<Option<PathBuf>>,
    /// The status of the current scan generation; older scans cannot write it.
    status: Arc<Mutex<Tracked>>,
    /// Only one scan runs at a time; a later one waits and then finds little to do.
    scan_lock: Arc<Mutex<()>>,
    /// Watches the whole vault; replacing it stops the previous watch.
    watcher: Mutex<Option<Watch>>,
    /// The read connection the read commands share (#1659).
    pub(super) reader: Reader,
}

#[derive(Default)]
struct Tracked {
    generation: u64,
    status: Option<IndexStatus>,
    /// Why the vault of the latest `index_start` is not watched.
    unwatched: Option<String>,
}

impl Tracked {
    /// Keeps `status`, with the state of the watcher, as the current one.
    fn publish(&mut self, mut status: IndexStatus) -> IndexStatus {
        status.unwatched.clone_from(&self.unwatched);
        self.status = Some(status.clone());
        status
    }

    /// The status after a rescan of the watcher; `None` while the scan of `index_start` runs,
    /// which reports for itself.
    fn rescanned(&mut self, outcome: Result<usize, String>) -> Option<IndexStatus> {
        if self.status.as_ref().is_some_and(|s| s.state == "scanning") {
            return None;
        }
        Some(self.publish(finished(outcome)))
    }
}

/// The status of a finished scan: the number of notes, or why it failed.
fn finished(outcome: Result<usize, String>) -> IndexStatus {
    match outcome {
        Ok(notes) => IndexStatus {
            state: "ready".into(),
            notes,
            ..IndexStatus::idle()
        },
        Err(e) => IndexStatus {
            state: "error".into(),
            error: Some(e),
            ..IndexStatus::idle()
        },
    }
}

impl IndexState {
    /// The notes that link to any of `targets`, from the index; `None` while the index is
    /// missing or still being built (it may not know every link yet).
    pub fn referrers(&self, targets: &[String]) -> Option<Vec<String>> {
        let ready = self
            .status
            .lock()
            .unwrap()
            .status
            .as_ref()
            .is_some_and(|s| s.state == "ready");
        if !ready {
            return None;
        }
        read::referrers(&self.conn().ok()?, targets).ok()
    }
}

/// Publishes `status` unless a newer scan has started since `generation`.
fn set_status(app: &AppHandle, shared: &Mutex<Tracked>, generation: u64, status: IndexStatus) {
    let mut tracked = shared.lock().unwrap();
    if tracked.generation != generation {
        return;
    }
    let status = tracked.publish(status);
    let _ = app.emit(INDEX_EVENT, status);
}

/// Starts a background scan of the vault at `root` and returns at once. Call it after the first
/// note is shown. A scan already running for the same vault is left alone.
#[tauri::command]
pub fn index_start(
    app: AppHandle,
    state: State<'_, IndexState>,
    root: String,
) -> Result<(), CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let root = PathBuf::from(root);
    app.state::<Access>().folder(&root)?;
    let db = index_path(&data_dir, &root);
    {
        let mut current = state.db.lock().unwrap();
        let scanning = state
            .status
            .lock()
            .unwrap()
            .status
            .as_ref()
            .is_some_and(|s| s.state == "scanning");
        if scanning && current.as_deref() == Some(db.as_path()) {
            return Ok(());
        }
        *current = Some(db.clone());
    }
    let shared = state.status.clone();
    let scan_lock = state.scan_lock.clone();
    // A watch of the vault opened before must not stay when this one cannot start.
    let (watch, unwatched) = match watch_vault(&app, &db, &root, scan_lock.clone()) {
        Ok(w) => (Some(w), None),
        Err(e) => {
            log::warn!("vault watcher not started for {}: {e}", root.display());
            (None, Some(e))
        }
    };
    *state.watcher.lock().unwrap() = watch;
    // The folder triggers of agent scripts follow the vault that is open (#299).
    #[cfg(desktop)]
    crate::scripts::trigger::open_vault(&app, &root);
    let generation = {
        let mut tracked = shared.lock().unwrap();
        tracked.generation += 1;
        tracked.unwatched = unwatched;
        tracked.generation
    };
    set_status(
        &app,
        &shared,
        generation,
        IndexStatus {
            state: "scanning".into(),
            ..IndexStatus::idle()
        },
    );
    std::thread::spawn(move || {
        let _one_at_a_time = scan_lock.lock().unwrap_or_else(|e| e.into_inner());
        run_scan(&app, &shared, generation, &db, &root)
    });
    Ok(())
}

/// Watches `root` recursively. Each debounced batch is mapped to changes, applied to the index
/// (after a running scan) and then announced as `vault-changed`. A batch with lost events, or one
/// that cannot be applied, is followed by a scan instead and announced as `vault-rescanned`.
fn watch_vault(
    app: &AppHandle,
    db: &Path,
    root: &Path,
    scan_lock: Arc<Mutex<()>>,
) -> Result<Watch, String> {
    let (app, db, vault) = (app.clone(), db.to_path_buf(), root.to_path_buf());
    watcher::watch(
        &[root.to_path_buf()],
        RecursiveMode::Recursive,
        Duration::from_millis(300),
        move |batch: Batch| {
            #[cfg(desktop)]
            crate::scripts::trigger::notice(&app, &batch.paths);
            let _one_at_a_time = scan_lock.lock().unwrap_or_else(|e| e.into_inner());
            follow_batch(
                &db,
                &vault,
                &batch,
                |changes| {
                    let _ = app.emit(VAULT_CHANGED_EVENT, changes);
                },
                || rescan_vault(&app, &db, &vault),
            );
        },
    )
    .map_err(|e| e.to_string())
}

/// Scans the vault again for the watcher and tells the frontend, also when the scan fails: the
/// tree and the open tabs follow the disk without the index.
fn rescan_vault(app: &AppHandle, db: &Path, root: &Path) {
    let outcome = rescan(db, root);
    if let Err(e) = &outcome {
        log::warn!("vault not scanned again: {e}");
    }
    let state = app.state::<IndexState>();
    // Another vault may have been opened while this batch ran.
    if state.db.lock().unwrap().as_deref() != Some(db) {
        return;
    }
    let (changes, notes): (Vec<VaultChange>, _) = match outcome {
        Ok(scanned) => (scanned.changes, Ok(scanned.notes)),
        Err(e) => (Vec::new(), Err(e.to_string())),
    };
    let status = state.status.lock().unwrap().rescanned(notes);
    if let Some(status) = status {
        let _ = app.emit(INDEX_EVENT, status);
    }
    let _ = app.emit(VAULT_RESCANNED_EVENT, &changes);
}

fn run_scan(app: &AppHandle, shared: &Mutex<Tracked>, generation: u64, db: &Path, root: &Path) {
    let outcome = open(db).and_then(|mut conn| {
        scan(&mut conn, root, |p| {
            set_status(
                app,
                shared,
                generation,
                IndexStatus {
                    state: "scanning".into(),
                    done: p.done,
                    total: p.total,
                    notes: 0,
                    error: None,
                    unwatched: None,
                },
            );
        })?;
        read::note_count(&conn)
    });
    let status = finished(outcome.map_err(|e| e.to_string()));
    set_status(app, shared, generation, status);
}

#[tauri::command]
pub async fn notes(state: State<'_, IndexState>) -> Result<Vec<NoteSummary>, CommandError> {
    state.read(read::notes).await
}

#[tauri::command]
pub async fn note_meta(
    state: State<'_, IndexState>,
    path: String,
) -> Result<Option<NoteRecord>, CommandError> {
    state.read(move |conn| read::note_meta(conn, &path)).await
}

#[tauri::command]
pub async fn backlinks(
    state: State<'_, IndexState>,
    path: String,
) -> Result<Vec<Backlink>, CommandError> {
    state.read(move |conn| read::backlinks(conn, &path)).await
}

#[tauri::command]
pub async fn related_notes(
    state: State<'_, IndexState>,
    path: String,
) -> Result<Vec<RelatedNote>, CommandError> {
    state.read(move |conn| read::related(conn, &path)).await
}

#[tauri::command]
pub async fn unlinked_mentions(
    state: State<'_, IndexState>,
    path: String,
) -> Result<Vec<UnlinkedMention>, CommandError> {
    let conn = state.conn()?;
    crate::command_error::blocking(move || {
        read::unlinked_mentions(&conn, &path).map_err(|e| e.to_string())
    })
    .await
}

/// The link notes with reader text under `## Archive`, for the badges of their cards.
#[tauri::command]
pub async fn link_reader_notes(state: State<'_, IndexState>) -> Result<Vec<String>, CommandError> {
    let conn = state.conn()?;
    crate::command_error::blocking(move || {
        crate::links::cards::reader_notes(&conn).map_err(|e| e.to_string())
    })
    .await
}

/// The tasks of the vault that `filter` lets through (#1218), without those of the template folder.
#[tauri::command]
pub async fn tasks(
    state: State<'_, IndexState>,
    app_state: State<'_, AppState>,
    filter: TaskFilter,
) -> Result<Vec<TaskRow>, CommandError> {
    let conn = state.conn()?;
    let root = crate::commands::files::vault_root_of(&app_state).ok();
    crate::command_error::blocking(move || {
        let templates = root.and_then(|r| crate::fileops::template_folder(&r));
        tasks::tasks(&conn, &filter, templates.as_deref()).map_err(|e| e.to_string())
    })
    .await
}

/// The notes with the frontmatter property `key`; with `value` only those whose value equals it
/// (case-insensitive) or, for a list, contains it (#826: the note of the highlights of a source).
#[tauri::command]
pub async fn notes_by_property(
    state: State<'_, IndexState>,
    key: String,
    value: Option<String>,
) -> Result<Vec<read::PropertyMatch>, CommandError> {
    state
        .read(move |conn| read::notes_by_property(conn, &key, value.as_deref()))
        .await
}

/// The answer of `properties`: the names, or with `property` the values of that property.
#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum PropertiesAnswer {
    Names(Vec<read::PropertyCount>),
    Values(Vec<read::PropertyValueCount>),
}

/// The property names of the notes with their counts and types (#1026), most used first; `folder`
/// limits it to the notes in it and below. With `property` the distinct values of that property
/// with their counts instead (at most 200).
#[tauri::command]
pub async fn properties(
    state: State<'_, IndexState>,
    folder: Option<String>,
    property: Option<String>,
) -> Result<PropertiesAnswer, CommandError> {
    state
        .read(move |conn| match property {
            Some(name) => {
                read::property_values(conn, &name, folder.as_deref()).map(PropertiesAnswer::Values)
            }
            None => read::properties(conn, folder.as_deref()).map(PropertiesAnswer::Names),
        })
        .await
}

#[tauri::command]
pub async fn tags(state: State<'_, IndexState>) -> Result<Vec<TagCount>, CommandError> {
    state.read(read::tags).await
}

#[tauri::command]
pub async fn search_notes(
    state: State<'_, IndexState>,
    query: String,
) -> Result<Vec<SearchHit>, CommandError> {
    state.read(move |conn| search::search(conn, &query)).await
}

/// A folder of the workspace a search or the switcher covers.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct RootArg {
    pub path: String,
    pub name: String,
}

/// The roots the user chose: the others are neither scanned nor read.
fn chosen(app: &AppHandle, mut roots: Vec<RootArg>) -> Vec<RootArg> {
    let access = app.state::<Access>();
    roots.retain(|root| access.covers_folder(Path::new(&root.path)));
    roots
}

/// A note of the workspace with the root it is in.
#[derive(Debug, Clone, serde::Serialize)]
pub struct WorkspaceNote {
    pub root: String,
    #[serde(rename = "rootPath")]
    pub root_path: String,
    #[serde(flatten)]
    pub note: NoteSummary,
}

/// Brings the index of every root up to date (the scan of the first root is the window's own
/// `index_start`; for it this is an incremental pass). Returns when all are done.
#[tauri::command]
pub async fn workspace_index(
    app: AppHandle,
    state: State<'_, IndexState>,
    roots: Vec<RootArg>,
) -> Result<(), CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let scan_lock = state.scan_lock.clone();
    let roots = chosen(&app, roots);
    crate::command_error::blocking(move || {
        for root in roots {
            let _one_at_a_time = scan_lock.lock().unwrap_or_else(|e| e.into_inner());
            let path = PathBuf::from(&root.path);
            if !path.is_dir() {
                continue;
            }
            let mut conn = open(&index_path(&data_dir, &path)).map_err(|e| e.to_string())?;
            scan(&mut conn, &path, |_| {}).map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
}

/// Full-text search over all `roots` (#117), each hit naming its root.
#[tauri::command]
pub async fn search_workspace(
    app: AppHandle,
    roots: Vec<RootArg>,
    query: String,
) -> Result<Vec<SearchHit>, CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let roots = chosen(&app, roots);
    crate::command_error::blocking(move || {
        search_workspace_in(&data_dir, &roots, &query).map_err(|e| e.to_string())
    })
    .await
}

/// The notes of all `roots` for the quick switcher.
#[tauri::command]
pub async fn workspace_notes(
    app: AppHandle,
    roots: Vec<RootArg>,
) -> Result<Vec<WorkspaceNote>, CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let roots = chosen(&app, roots);
    crate::command_error::blocking(move || {
        workspace_notes_in(&data_dir, &roots).map_err(|e| e.to_string())
    })
    .await
}

/// The notes of all `roots` with the links between them (#1225); see `graph::graph`.
#[tauri::command]
pub async fn vault_graph(app: AppHandle, roots: Vec<RootArg>) -> Result<VaultGraph, CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let roots = chosen(&app, roots);
    crate::command_error::blocking(move || {
        let conns = open_roots(&data_dir, &roots).map_err(|e| e.to_string())?;
        graph::join(&search_roots_of(&roots, &conns)).map_err(|e| e.to_string())
    })
    .await
}

/// Every note of all `roots` that matches `query` (#1225), for the filter of the graph.
#[tauri::command]
pub async fn graph_matches(
    app: AppHandle,
    roots: Vec<RootArg>,
    query: String,
) -> Result<Vec<search::GraphMatch>, CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let roots = chosen(&app, roots);
    crate::command_error::blocking(move || {
        let conns = open_roots(&data_dir, &roots).map_err(|e| e.to_string())?;
        search::matching_notes(&search_roots_of(&roots, &conns), &query).map_err(|e| e.to_string())
    })
    .await
}

/// The tree around a note or a search query (#1233), `depth` 1 to 4; see `mind_map::build`.
#[tauri::command]
pub async fn mind_map(
    app: AppHandle,
    roots: Vec<RootArg>,
    start: Start,
    depth: u32,
) -> Result<MindMap, CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let roots = chosen(&app, roots);
    crate::command_error::blocking(move || {
        let conns = open_roots(&data_dir, &roots).map_err(|e| e.to_string())?;
        mind_map::build(&search_roots_of(&roots, &conns), &start, depth)
    })
    .await
}

pub(crate) fn search_workspace_in(
    data_dir: &Path,
    roots: &[RootArg],
    query: &str,
) -> rusqlite::Result<Vec<SearchHit>> {
    let conns = open_roots(data_dir, roots)?;
    search::search_roots(&search_roots_of(roots, &conns), query)
}

/// Each root with its connection, as the search reads them.
fn search_roots_of<'a>(
    roots: &'a [RootArg],
    conns: &'a [rusqlite::Connection],
) -> Vec<search::SearchRoot<'a>> {
    roots
        .iter()
        .zip(conns)
        .map(|(r, conn)| search::SearchRoot {
            name: &r.name,
            path: &r.path,
            conn,
        })
        .collect()
}

pub(crate) fn workspace_notes_in(
    data_dir: &Path,
    roots: &[RootArg],
) -> rusqlite::Result<Vec<WorkspaceNote>> {
    let conns = open_roots(data_dir, roots)?;
    let mut out = Vec::new();
    for (root, conn) in roots.iter().zip(&conns) {
        for note in read::notes(conn)? {
            out.push(WorkspaceNote {
                root: root.name.clone(),
                root_path: root.path.clone(),
                note,
            });
        }
    }
    Ok(out)
}

/// The index of each root that exists; a root without a folder gets an empty one.
fn open_roots(data_dir: &Path, roots: &[RootArg]) -> rusqlite::Result<Vec<rusqlite::Connection>> {
    roots
        .iter()
        .map(|r| open(&index_path(data_dir, Path::new(&r.path))))
        .collect()
}

/// The dead links of the link notes in the vault at `root` (requests the network; see
/// `links::dead`). `force` requests links again that were checked within a week.
#[tauri::command]
pub async fn check_dead_links(
    app: AppHandle,
    state: State<'_, IndexState>,
    root: String,
    exclude: Vec<String>,
    force: bool,
) -> Result<Vec<DeadLink>, CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    app.state::<Access>().folder(Path::new(&root))?;
    let notes = health::link_notes(&state.conn()?, &exclude).map_err(|e| e.to_string())?;
    let cache = dead::cache_path(&data_dir, Path::new(&root));
    crate::command_error::blocking(move || {
        dead::check(
            &notes,
            &cache,
            force,
            &dead::Settings::default(),
            chrono::Local::now().fixed_offset(),
        )
    })
    .await
}

#[tauri::command]
pub fn index_status(state: State<'_, IndexState>) -> IndexStatus {
    state
        .status
        .lock()
        .unwrap()
        .status
        .clone()
        .unwrap_or_else(IndexStatus::idle)
}

#[cfg(test)]
mod status_tests {
    use super::*;

    fn scanning() -> IndexStatus {
        IndexStatus {
            state: "scanning".into(),
            ..IndexStatus::idle()
        }
    }

    #[test]
    fn every_status_says_that_the_vault_is_not_watched() {
        let mut tracked = Tracked {
            unwatched: Some("limit reached".into()),
            ..Tracked::default()
        };
        assert_eq!(
            tracked.publish(scanning()).unwatched.as_deref(),
            Some("limit reached")
        );
        let ready = tracked.publish(finished(Ok(3)));
        assert_eq!(ready.unwatched.as_deref(), Some("limit reached"));
        tracked.unwatched = None;
        assert_eq!(tracked.publish(finished(Ok(3))).unwatched, None);
    }

    #[test]
    fn a_rescan_leaves_the_status_of_a_running_scan() {
        let mut tracked = Tracked::default();
        tracked.publish(scanning());
        assert_eq!(tracked.rescanned(Ok(1)), None);
        tracked.publish(finished(Ok(1)));
        assert_eq!(tracked.rescanned(Ok(2)).unwrap().notes, 2);
        let failed = tracked.rescanned(Err("broken".into())).unwrap();
        assert_eq!(failed.state, "error");
        assert_eq!(failed.error.as_deref(), Some("broken"));
    }
}
