//! Tauri side of the index: one vault at a time, scanned on a background thread.

use crate::command_error::CommandError;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use std::time::Duration;

use notify::RecursiveMode;
use tauri::{AppHandle, Emitter, Manager, State};

use super::watch::{apply_changes, known_files, map_events};
use crate::watcher::{self, Watch};

use super::graph::{self, VaultGraph};
use super::health::{self, HealthReport};
use super::mind_map::{self, MindMap, Start};
use super::read::{self, IndexStatus, UnlinkedMention};
use super::search;
use super::tasks::{self, TaskFilter, TaskRow};
use super::{
    index_path, open, scan, Backlink, NoteRecord, NoteSummary, RelatedNote, SearchHit, TagCount,
};
use crate::bases::{self, BaseResult, BaseView, SortKey};
use crate::links::dead::{self, DeadLink};
use crate::AppState;

/// Event carrying the `IndexStatus` whenever it changes.
pub const INDEX_EVENT: &str = "index-status";
/// Event carrying the `VaultChange`s of one debounced batch, after the index applied them.
pub const VAULT_CHANGED_EVENT: &str = "vault-changed";

#[derive(Default)]
pub struct IndexState {
    db: Mutex<Option<PathBuf>>,
    /// The status of the current scan generation; older scans cannot write it.
    status: Arc<Mutex<Tracked>>,
    /// Only one scan runs at a time; a later one waits and then finds little to do.
    scan_lock: Arc<Mutex<()>>,
    /// Watches the whole vault; replacing it stops the previous watch.
    watcher: Mutex<Option<Watch>>,
    /// The read connection the read commands share (#1659), with the index file it is open on.
    reader: Reader,
}

/// One connection that is opened on the first read and reused by the next ones. The reads take
/// turns on it, as they did on the main thread before; a read of another index file, or one that
/// failed, opens it anew.
type Reader = Arc<Mutex<Option<(PathBuf, rusqlite::Connection)>>>;

/// Runs `read` on the connection of `reader` to the index at `db`, opening it when needed.
fn read_shared<T>(
    reader: &Mutex<Option<(PathBuf, rusqlite::Connection)>>,
    db: &Path,
    read: impl FnOnce(&rusqlite::Connection) -> Result<T, String>,
) -> Result<T, String> {
    let mut slot = reader.lock().unwrap_or_else(|e| e.into_inner());
    if slot.as_ref().is_none_or(|(open_on, _)| open_on != db) {
        *slot = None;
        *slot = Some((db.to_path_buf(), open(db).map_err(|e| e.to_string())?));
    }
    let (_, conn) = slot.as_ref().expect("the reader was just opened");
    let answer = read(conn);
    if answer.is_err() {
        *slot = None;
    }
    answer
}

#[derive(Default)]
struct Tracked {
    generation: u64,
    status: Option<IndexStatus>,
}

impl IndexState {
    pub(crate) fn conn(&self) -> Result<rusqlite::Connection, String> {
        open(&self.db()?).map_err(|e| e.to_string())
    }

    fn db(&self) -> Result<PathBuf, String> {
        let db = self.db.lock().unwrap().clone();
        Ok(db.ok_or("no vault is indexed yet")?)
    }

    /// Runs `read` on the shared read connection of the indexed vault, in the calling thread.
    pub(crate) fn read_now<T>(
        &self,
        read: impl FnOnce(&rusqlite::Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        read_shared(&self.reader, &self.db()?, read)
    }

    /// Runs `read` on the shared read connection of the indexed vault on the blocking pool, so
    /// the main thread stays free (#1659).
    pub(crate) async fn read<T, F>(&self, read: F) -> Result<T, CommandError>
    where
        T: Send + 'static,
        F: FnOnce(&rusqlite::Connection) -> Result<T, String> + Send + 'static,
    {
        let db = self.db()?;
        let reader = self.reader.clone();
        crate::command_error::blocking(move || read_shared(&reader, &db, read)).await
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
    tracked.status = Some(status.clone());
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
    match watch_vault(&app, &db, &root, scan_lock.clone()) {
        Ok(w) => *state.watcher.lock().unwrap() = Some(w),
        Err(e) => log::warn!("vault watcher not started: {e}"),
    }
    // The folder triggers of agent scripts follow the vault that is open (#299).
    #[cfg(desktop)]
    crate::scripts::trigger::open_vault(&app, &root);
    let generation = {
        let mut tracked = shared.lock().unwrap();
        tracked.generation += 1;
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
/// (after a running scan) and then announced as `vault-changed`.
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
        move |raw| {
            #[cfg(desktop)]
            crate::scripts::trigger::notice(&app, &raw);
            let _one_at_a_time = scan_lock.lock().unwrap_or_else(|e| e.into_inner());
            let Ok(mut conn) = open(&db) else { return };
            let Ok(known) = known_files(&conn) else {
                return;
            };
            let changes = map_events(&vault, &raw, &known);
            if changes.is_empty() || apply_changes(&mut conn, &vault, &changes).is_err() {
                return;
            }
            let _ = app.emit(VAULT_CHANGED_EVENT, &changes);
        },
    )
    .map_err(|e| e.to_string())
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
                },
            );
        })?;
        read::note_count(&conn)
    });
    let status = match outcome {
        Ok(notes) => IndexStatus {
            state: "ready".into(),
            notes,
            ..IndexStatus::idle()
        },
        Err(e) => IndexStatus {
            state: "error".into(),
            error: Some(e.to_string()),
            ..IndexStatus::idle()
        },
    };
    set_status(app, shared, generation, status);
}

#[tauri::command]
pub async fn notes(state: State<'_, IndexState>) -> Result<Vec<NoteSummary>, CommandError> {
    state
        .read(|conn| read::notes(conn).map_err(|e| e.to_string()))
        .await
}

#[tauri::command]
pub async fn note_meta(
    state: State<'_, IndexState>,
    path: String,
) -> Result<Option<NoteRecord>, CommandError> {
    state
        .read(move |conn| read::note_meta(conn, &path).map_err(|e| e.to_string()))
        .await
}

#[tauri::command]
pub async fn backlinks(
    state: State<'_, IndexState>,
    path: String,
) -> Result<Vec<Backlink>, CommandError> {
    state
        .read(move |conn| read::backlinks(conn, &path).map_err(|e| e.to_string()))
        .await
}

#[tauri::command]
pub async fn related_notes(
    state: State<'_, IndexState>,
    path: String,
) -> Result<Vec<RelatedNote>, CommandError> {
    state
        .read(move |conn| read::related(conn, &path).map_err(|e| e.to_string()))
        .await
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

/// The views of the `.base` file with the text `source`, in the order of the file.
#[tauri::command]
pub fn base_views(source: String) -> Result<Vec<BaseView>, CommandError> {
    (bases::views(&source)).map_err(CommandError::from)
}

/// The table of a view (index in `base_views`; default: the first table view) of the `.base` file
/// with the text `source`, answered from the index. `sort` comes before the sort of the view.
#[tauri::command]
pub async fn base_query(
    state: State<'_, IndexState>,
    source: String,
    view: Option<usize>,
    sort: Option<SortKey>,
    this_file: Option<String>,
) -> Result<BaseResult, CommandError> {
    let conn = state.conn()?;
    let now = chrono::Utc::now().timestamp_millis();
    crate::command_error::blocking(move || {
        bases::query(
            &conn,
            &source,
            view,
            sort.as_ref(),
            this_file.as_deref(),
            now,
        )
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
        .read(move |conn| {
            read::notes_by_property(conn, &key, value.as_deref()).map_err(|e| e.to_string())
        })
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
        .read(move |conn| {
            match property {
                Some(name) => read::property_values(conn, &name, folder.as_deref())
                    .map(PropertiesAnswer::Values),
                None => read::properties(conn, folder.as_deref()).map(PropertiesAnswer::Names),
            }
            .map_err(|e| e.to_string())
        })
        .await
}

#[tauri::command]
pub async fn tags(state: State<'_, IndexState>) -> Result<Vec<TagCount>, CommandError> {
    state
        .read(|conn| read::tags(conn).map_err(|e| e.to_string()))
        .await
}

#[tauri::command]
pub async fn search_notes(
    state: State<'_, IndexState>,
    query: String,
) -> Result<Vec<SearchHit>, CommandError> {
    state
        .read(move |conn| search::search(conn, &query).map_err(|e| e.to_string()))
        .await
}

/// A folder of the workspace a search or the switcher covers.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct RootArg {
    pub path: String,
    pub name: String,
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
    crate::command_error::blocking(move || {
        workspace_notes_in(&data_dir, &roots).map_err(|e| e.to_string())
    })
    .await
}

/// The notes of all `roots` with the links between them (#1225); see `graph::graph`.
#[tauri::command]
pub async fn vault_graph(app: AppHandle, roots: Vec<RootArg>) -> Result<VaultGraph, CommandError> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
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

#[tauri::command]
pub async fn vault_health(
    state: State<'_, IndexState>,
    exclude: Vec<String>,
) -> Result<HealthReport, CommandError> {
    state
        .read(move |conn| health::report(conn, &exclude).map_err(|e| e.to_string()))
        .await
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
mod tests;
