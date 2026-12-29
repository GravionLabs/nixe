//! Tauri side of the index: one vault at a time, scanned on a background thread.

use crate::command_error::{blocking_coded, CommandError};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, Manager, State};

use super::graph::{self, VaultGraph};
use super::health;
use super::mind_map::{self, MindMap, Start};
use super::read::{self, UnlinkedMention};
use super::reader::Reader;
use super::search::{self, SearchError, Stop};
use super::search_run::Searches;
use super::status::{finished, IndexStatus, Tracked};
use super::tags::TagTreeRow;
use super::tasks::{self, TaskFilter, TaskRow};
use super::vault_watch::watch_vault;
use super::{
    index_path, open, scan, Backlink, NoteRecord, NoteSummary, RelatedNote, SearchHit, TagCount,
};
use crate::access::Access;
use crate::links::dead::{self, DeadLink};
use crate::watcher::Watch;
use crate::AppState;

/// Event carrying the `IndexStatus` whenever it changes.
pub const INDEX_EVENT: &str = "index-status";

#[derive(Default)]
pub struct IndexState {
    pub(super) db: Mutex<Option<PathBuf>>,
    /// The status of the current scan generation; older scans cannot write it.
    pub(super) status: Arc<Mutex<Tracked>>,
    /// Only one scan runs at a time; a later one waits and then finds little to do.
    scan_lock: Arc<Mutex<()>>,
    /// Watches the whole vault; replacing it stops the previous watch.
    watcher: Mutex<Option<Watch>>,
    /// The read connection the read commands share (#1659).
    pub(super) reader: Reader,
    /// The searches the user types, on a connection of their own (#2138).
    pub(super) searches: Searches,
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
pub async fn tag_tree(state: State<'_, IndexState>) -> Result<Vec<TagTreeRow>, CommandError> {
    state.read(super::tags::tag_tree).await
}

#[tauri::command]
pub async fn search_notes(
    state: State<'_, IndexState>,
    query: String,
) -> Result<Vec<SearchHit>, CommandError> {
    let stop = state.searches.next();
    state.search(query, stop).await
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
    state: State<'_, IndexState>,
    roots: Vec<RootArg>,
    query: String,
) -> Result<Vec<SearchHit>, CommandError> {
    let stop = state.searches.next();
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let roots = chosen(&app, roots);
    blocking_coded(move || search_workspace_in(&data_dir, &roots, &query, &stop)).await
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
    let stop = Stop::limited();
    blocking_coded(move || {
        let conns = open_roots(&data_dir, &roots)?;
        search::matching_notes_until(&search_roots_of(&roots, &conns), &query, &stop)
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
    let stop = Stop::limited();
    blocking_coded(move || {
        let conns = open_roots(&data_dir, &roots).map_err(|e| e.to_string())?;
        mind_map::build_until(&search_roots_of(&roots, &conns), &start, depth, &stop)
    })
    .await
}

pub(crate) fn search_workspace_in(
    data_dir: &Path,
    roots: &[RootArg],
    query: &str,
    stop: &Stop,
) -> Result<Vec<SearchHit>, SearchError> {
    let conns = open_roots(data_dir, roots)?;
    search::search_roots_until(&search_roots_of(roots, &conns), query, stop)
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
