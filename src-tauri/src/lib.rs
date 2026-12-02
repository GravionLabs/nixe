#[cfg(desktop)]
use std::io::{IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use notify::RecursiveMode;
use tauri::{AppHandle, Emitter, Manager, State};

mod appearance;
mod attachments;
mod bases;
mod bookmarks;
#[cfg(desktop)]
mod capture;
#[cfg(desktop)]
mod capture_app;
/// Mobile has no global shortcut or capture window; the commands exist so the handler list is shared.
#[cfg(not(desktop))]
mod capture_app {
    const UNSUPPORTED: &str = "capture is not available on mobile";

    #[tauri::command]
    pub fn capture_save(_text: String) -> Result<String, String> {
        Err(UNSUPPORTED.into())
    }
    #[tauri::command]
    pub fn capture_save_link(_url: String) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
    #[tauri::command]
    pub fn capture_note_names() -> Vec<String> {
        Vec::new()
    }
    #[tauri::command]
    pub fn capture_link_title(_url: String) -> Option<String> {
        None
    }
    #[tauri::command]
    pub fn capture_hide() {}
    #[tauri::command]
    pub fn capture_apply() -> Result<(), String> {
        Ok(())
    }
}
#[cfg(desktop)]
pub mod cli;
#[cfg(desktop)]
pub mod cli_export;
#[cfg(desktop)]
mod cli_install;
#[cfg(desktop)]
mod cli_write;
mod conflict;
mod credentials;
mod daily;
mod epub;
mod fileops;
mod folds;
mod git;
mod gitclone;
mod gitprovider;
mod gitsync;
mod highlights;
mod index;
mod links;
mod logging;
#[cfg(desktop)]
pub mod mcp;
#[cfg(desktop)]
mod mcp_write;
#[cfg(desktop)]
mod menu;
#[cfg(desktop)]
mod native_host;
#[cfg(any(debug_assertions, mobile))]
mod notes;
mod pdf;
#[cfg(desktop)]
mod pdf_print;
mod piped;
mod reading;
mod review;
mod rooted;
#[cfg(desktop)]
mod scripts;
mod settings;
mod site;
#[cfg(desktop)]
mod terminal;
#[cfg(test)]
mod test_dir;
mod tree;
mod vault;
mod watcher;
pub mod workspace;
mod write;

/// The identifier of `tauri.conf.json`, for the directories that are needed without a running app.
const APP_IDENTIFIER: &str = "dev.nixe.app";

/// Event telling the frontend that a file or folder is waiting in `take_pending_file`.
const OPEN_FILE_EVENT: &str = "open-file-requested";
/// Event emitted when the watched file changed on disk (payload: path).
/// Event telling the frontend that a `nixe export` waits in `take_pending_export`.
const EXPORT_EVENT: &str = "export-requested";
const FILE_CHANGED_EVENT: &str = "file-changed";
/// A file or folder appeared, went or moved in a further root of the workspace (#568).
const ROOTS_CHANGED_EVENT: &str = "roots-changed";

#[derive(Default)]
struct AppState {
    /// File or folder requested via CLI argument, OS file association or a second instance.
    pending_file: Mutex<Option<String>>,
    /// Export requested by `nixe export`.
    pending_export: Mutex<Option<cli_export::ExportRequest>>,
    /// The process runs only for a `nixe export` into a file: `finish_export` ends it.
    headless_export: std::sync::atomic::AtomicBool,
    watcher: Mutex<Option<watcher::Watch>>,
    /// Watches the further roots of the workspace so the file tree follows the disk (#568).
    roots_watcher: Mutex<Option<watcher::Watch>>,
    /// Vault root last returned by `find_vault_root`; notes below it may be written.
    vault_root: Mutex<Option<PathBuf>>,
    /// Note last passed to `watch_file` (the open one); it and its siblings may be written.
    open_file: Mutex<Option<PathBuf>>,
    /// Set by `git_clone_cancel`; stops the running clone (#78).
    clone_cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

/// Paths are handed to the frontend with forward slashes on every platform.
fn path_to_string(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Smoke-test document shown on mobile, where there is no CLI or file association yet.
/// Writes `BUNDLED_FIXTURE` below `dir` and returns its path.
#[cfg(any(mobile, test))]
fn write_bundled_fixture(dir: &Path) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join("ios.md");
    std::fs::write(&path, include_str!("../../fixtures/ios.md"))?;
    Ok(path)
}

/// Reads piped Markdown into `piped::file_path()`. Does nothing for a terminal stdin. True when
/// this process stored content, which its start must then keep.
#[cfg(desktop)]
fn capture_stdin(args: &[String]) -> bool {
    if !args.iter().skip(1).any(|arg| arg == "-") || std::io::stdin().is_terminal() {
        return false;
    }
    let mut content = Vec::new();
    if std::io::stdin().read_to_end(&mut content).is_err() {
        return false;
    }
    let Some(path) = piped::file_path() else {
        eprintln!("nixe: no home directory to keep the piped content in");
        return false;
    };
    // The logger starts later, so the error goes to the terminal that piped the content.
    piped::write(&path, &content)
        .map_err(|e| eprintln!("nixe: piped content not stored: {e}"))
        .is_ok()
}

/// First CLI argument (after the binary) that points to an existing file or folder.
/// `-` stands for the captured stdin content in `piped` (`piped::file_path()`).
fn path_from_args(args: &[String], cwd: &Path, piped: Option<&Path>) -> Option<String> {
    args.iter()
        .skip(1)
        .filter_map(|arg| match arg.as_str() {
            // Only the file itself: a symlink in its place is not followed.
            "-" => piped
                .filter(|path| path.symlink_metadata().is_ok_and(|m| m.is_file()))
                .map(Path::to_path_buf),
            _ if arg.starts_with('-') => None,
            _ => dunce::canonicalize(cwd.join(arg)).ok(),
        })
        .find(|path| path.exists())
        .map(|path| path_to_string(&path))
}

fn queue_file(app: &AppHandle, path: String) {
    *app.state::<AppState>().pending_file.lock().unwrap() = Some(path);
    let _ = app.emit(OPEN_FILE_EVENT, ());
}

#[tauri::command]
fn take_pending_file(state: State<'_, AppState>) -> Option<String> {
    state.pending_file.lock().unwrap().take()
}

#[tauri::command]
fn take_pending_export(state: State<'_, AppState>) -> Option<cli_export::ExportRequest> {
    state.pending_export.lock().unwrap().take()
}

/// Ends a headless `nixe export`: the file path goes to stdout, an error to stderr.
#[tauri::command]
fn finish_export(state: State<'_, AppState>, code: i32, message: String) {
    if !state
        .headless_export
        .load(std::sync::atomic::Ordering::SeqCst)
    {
        return;
    }
    if code == 0 {
        // A folder export has already named every file it wrote.
        if !message.is_empty() {
            println!("{message}");
        }
    } else {
        // The headless export reports on stderr as before; the log keeps a copy.
        log::error!("export failed (code {code}): {message}");
        eprintln!("nixe: {message}");
    }
    std::process::exit(code);
}

/// One note of a folder export: the progress goes to stderr, the written PDF to stdout.
#[tauri::command]
fn report_export_note(
    state: State<'_, AppState>,
    index: usize,
    total: usize,
    name: String,
    written: Option<String>,
    error: Option<String>,
) {
    if !state
        .headless_export
        .load(std::sync::atomic::Ordering::SeqCst)
    {
        return;
    }
    if let Some(error) = &error {
        log::error!("export of {name} failed: {error}");
    }
    // A closed pipe (`nixe export … | head`) must not end the export.
    let _ = writeln!(
        std::io::stderr(),
        "{}",
        cli_export::progress_line(index, total, &name, error.as_deref())
    );
    if let Some(written) = written {
        let _ = writeln!(std::io::stdout(), "{written}");
    }
}

/// Prints the document of the headless export window into `path` (`nixe export --format pdf
/// --out`).
#[cfg(desktop)]
#[tauri::command]
async fn print_export_pdf(
    window: tauri::WebviewWindow,
    path: String,
    page_size: String,
) -> Result<(), String> {
    let headless = &window.state::<AppState>().headless_export;
    if !headless.load(std::sync::atomic::Ordering::SeqCst) {
        return Err("only `nixe export` prints into a file".into());
    }
    // The print needs the main thread, so the wait for it does not run there.
    tauri::async_runtime::spawn_blocking(move || {
        pdf_print::print_window(&window, Path::new(&path), &page_size)
            .map_err(|e| format!("{path}: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Writes an exported file where the user chose (save dialog or `--out`).
#[tauri::command]
fn write_export_file(path: String, content: String) -> Result<(), String> {
    write_export(Path::new(&path), content.as_bytes()).map_err(|e| format!("{path}: {e}"))
}

/// Exports `folder` of a vault as a static website into `out`; the answer is the page count.
#[tauri::command]
fn export_site(folder: String, out: String, exclude: Vec<String>) -> Result<usize, String> {
    let folder = dunce::canonicalize(&folder).map_err(|e| format!("{folder}: {e}"))?;
    let summary = site::export_site(&site::SiteOptions {
        root: vault::find_vault_root(&folder),
        folder,
        out: PathBuf::from(out),
        exclude,
    })?;
    Ok(summary.pages)
}

fn write_export(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, bytes)
}

/// The media type of an image or font by its extension.
fn media_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        _ => return None,
    })
}

fn data_uri(path: &Path, bytes: &[u8]) -> Option<String> {
    use base64::Engine;
    let media = media_type(path)?;
    Some(format!(
        "data:{media};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// An image of a note as a `data:` URI, for the standalone HTML export. `None` for a file that
/// is missing or no image.
#[tauri::command]
fn read_data_uri(path: String) -> Option<String> {
    let path = Path::new(&path);
    data_uri(path, &std::fs::read(path).ok()?)
}

/// A file of the frontend bundle (the KaTeX fonts) as a `data:` URI. `None` in a dev build,
/// which serves the files from the dev server.
#[tauri::command]
fn read_bundled_data_uri(app: AppHandle, path: String) -> Option<String> {
    let asset = app.asset_resolver().get(path.clone())?;
    data_uri(Path::new(&path), &asset.bytes)
}

/// The bytes of an `.epub` book for the reader (#486). Only a book in the vault or in one of the
/// `roots` of the open workspace is returned, up to `epub::MAX_BYTES`.
#[tauri::command]
fn read_epub(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    roots: Vec<String>,
) -> Result<tauri::ipc::Response, String> {
    let mut allowed: Vec<PathBuf> = roots.into_iter().map(PathBuf::from).collect();
    allowed.extend(state.vault_root.lock().unwrap().clone());
    // The books that were downloaded (#491) live outside every vault.
    allowed.extend(books_dir(&app).ok());
    epub::read_epub(&allowed, Path::new(&path)).map(tauri::ipc::Response::new)
}

/// The bytes of a `.pdf` document for the PDF tab (#831). Only a PDF in the vault or in one of
/// the `roots` of the open workspace is returned, up to `pdf::MAX_BYTES`. Read off the main
/// thread: a PDF can be large.
#[tauri::command]
async fn read_pdf(
    state: State<'_, AppState>,
    path: String,
    roots: Vec<String>,
) -> Result<tauri::ipc::Response, String> {
    let mut allowed: Vec<PathBuf> = roots.into_iter().map(PathBuf::from).collect();
    allowed.extend(state.vault_root.lock().unwrap().clone());
    tauri::async_runtime::spawn_blocking(move || pdf::read_pdf(&allowed, Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}

/// `books/` of the app data directory: the downloaded EPUB books, never inside a vault (#491).
fn books_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("books"))
        .map_err(|e| e.to_string())
}

/// Downloads the EPUB book at an `https` URL into `books/` of the app data directory and returns
/// its path; a book downloaded before is reused (#491).
#[tauri::command]
async fn download_epub(app: AppHandle, url: String) -> Result<String, String> {
    let dir = books_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        epub::download_epub(&dir, &url, epub::MAX_BYTES).map(|p| p.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The saved reading position (JSON text) of an EPUB book in the open vault (#489); `None` when
/// there is none, the file is damaged or no vault is open.
#[tauri::command]
fn read_epub_position(state: State<'_, AppState>, key: String) -> Option<String> {
    reading::read_position(&vault_root_of(&state).ok()?, reading::Kind::Epub, &key)
}

/// Saves the reading position of an EPUB book in `.nixe/epub/` of the open vault.
#[tauri::command]
fn write_epub_position(
    state: State<'_, AppState>,
    key: String,
    content: String,
) -> Result<(), String> {
    reading::write_position(&vault_root_of(&state)?, reading::Kind::Epub, &key, &content)
}

/// The saved reading position (JSON text) of a PDF in the open vault (#838); `None` when there is
/// none, the file is damaged or no vault is open.
#[tauri::command]
fn read_pdf_position(state: State<'_, AppState>, key: String) -> Option<String> {
    reading::read_position(&vault_root_of(&state).ok()?, reading::Kind::Pdf, &key)
}

/// Saves the reading position of a PDF in `.nixe/pdf/` of the open vault.
#[tauri::command]
fn write_pdf_position(
    state: State<'_, AppState>,
    key: String,
    content: String,
) -> Result<(), String> {
    reading::write_position(&vault_root_of(&state)?, reading::Kind::Pdf, &key, &content)
}

/// Adds a highlight of a book, a saved link or a PDF to `.nixe/highlights/` of the open vault (#822)
/// and returns it with its id.
#[tauri::command]
fn highlight_add(
    state: State<'_, AppState>,
    highlight: highlights::NewHighlight,
) -> Result<highlights::Highlight, String> {
    highlights::add(&vault_root_of(&state)?, highlight)
}

/// The highlights of the source `root`/`path`, oldest first; with `url` also the link highlights
/// stored under another path with that URL. Empty when no vault is open.
#[tauri::command]
fn highlight_list(
    state: State<'_, AppState>,
    root: String,
    path: String,
    url: Option<String>,
) -> Vec<highlights::Highlight> {
    vault_root_of(&state)
        .map(|v| highlights::list(&v, &root, &path, url.as_deref()))
        .unwrap_or_default()
}

/// The highlight `id`; `None` when there is none or its file is damaged.
#[tauri::command]
fn highlight_get(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<highlights::Highlight>, String> {
    highlights::get(&vault_root_of(&state)?, &id)
}

/// Replaces the comment of the highlight `id` and returns the highlight.
#[tauri::command]
fn highlight_set_comment(
    state: State<'_, AppState>,
    id: String,
    comment: String,
) -> Result<highlights::Highlight, String> {
    highlights::set_comment(&vault_root_of(&state)?, &id, &comment)
}

/// Deletes the file of the highlight `id`.
#[tauri::command]
fn highlight_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    highlights::remove(&vault_root_of(&state)?, &id)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Atomically writes a note or a base. The backend decides what may be written: a Markdown or
/// `.base` file below the vault root, or a Markdown file in the folder of the open note. The
/// caller cannot name the root.
#[tauri::command]
fn write_text_file(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> Result<(), String> {
    let vault = state.vault_root.lock().unwrap().clone();
    let open = state.open_file.lock().unwrap().clone();
    let root = write::editor_write_root(vault.as_deref(), open.as_deref(), Path::new(&path))?;
    write::write_text_file(&root, Path::new(&path), &content)
}

/// `write_text_file` for an existing note, only while it still holds `expected`.
#[tauri::command]
fn replace_text_file(
    state: State<'_, AppState>,
    path: String,
    expected: String,
    content: String,
) -> Result<(), String> {
    let vault = state.vault_root.lock().unwrap().clone();
    let open = state.open_file.lock().unwrap().clone();
    let root = write::editor_write_root(vault.as_deref(), open.as_deref(), Path::new(&path))?;
    write::replace_text_file(&root, Path::new(&path), &expected, &content)
}

/// The vault root the file operations are confined to.
fn vault_root_of(state: &State<'_, AppState>) -> Result<PathBuf, String> {
    state
        .vault_root
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "no vault is open".to_string())
}

/// Git state of the vault; `None` when the vault is no Git repository.
#[tauri::command]
async fn git_vault_status(state: State<'_, AppState>) -> Result<Option<git::GitStatus>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::vault_status(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// The standard `.gitignore` entries the vault lacks; null without a repository (#443).
#[tauri::command]
async fn git_gitignore_missing(state: State<'_, AppState>) -> Result<Option<Vec<String>>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::gitignore_missing(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// Appends the missing entries to the `.gitignore` of the vault (#443).
#[tauri::command]
async fn git_gitignore_add(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::gitignore_add(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// Hides the `.gitignore` hint for this vault (#443).
#[tauri::command]
async fn git_gitignore_dismiss(state: State<'_, AppState>) -> Result<(), String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::gitignore_dismiss(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// The commits that touched a note, newest first, following renames (#105).
#[tauri::command]
async fn git_note_history(
    state: State<'_, AppState>,
    path: String,
    offset: usize,
    limit: usize,
) -> Result<Vec<git::HistoryEntry>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::note_history(&root, &path, offset, limit))
        .await
        .map_err(|e| e.to_string())?
}

/// The notes that differ between a commit and HEAD (or `to`) (#107).
#[tauri::command]
async fn git_changes_between(
    state: State<'_, AppState>,
    from: String,
    to: Option<String>,
) -> Result<Vec<git::GitChange>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::changes_between(&root, &from, to.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// The newest commit at or before a time, in seconds since the epoch (#107).
#[tauri::command]
async fn git_rev_at(state: State<'_, AppState>, time: i64) -> Result<Option<String>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::rev_at(&root, time))
        .await
        .map_err(|e| e.to_string())?
}

/// The commits of the vault, newest first, for the version picker (#321).
#[tauri::command]
async fn git_vault_log(
    state: State<'_, AppState>,
    offset: usize,
    limit: usize,
) -> Result<Vec<git::VaultCommit>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::vault_log(&root, offset, limit))
        .await
        .map_err(|e| e.to_string())?
}

/// The branches that wait for review (#108).
#[tauri::command]
async fn git_review_branches(
    state: State<'_, AppState>,
    prefix: String,
) -> Result<Vec<git::ReviewBranch>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::review_branches(&root, &prefix))
        .await
        .map_err(|e| e.to_string())?
}

/// The notes a branch changed against its merge base with HEAD (#108).
#[tauri::command]
async fn git_review_changes(
    state: State<'_, AppState>,
    rev: String,
) -> Result<git::ReviewChanges, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::review_changes(&root, &rev))
        .await
        .map_err(|e| e.to_string())?
}

/// The hunks of one note of a review branch (#109).
#[tauri::command]
async fn git_review_hunks(
    state: State<'_, AppState>,
    tip: String,
    path: String,
) -> Result<Vec<review::ReviewHunk>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || review::review_hunks(&root, &tip, &path))
        .await
        .map_err(|e| e.to_string())?
}

/// Commits the accepted changes of a review branch and optionally deletes the branch (#109).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn git_review_finish(
    state: State<'_, AppState>,
    branch: String,
    tip: String,
    decisions: Vec<review::NoteDecision>,
    delete_branch: bool,
    name: Option<String>,
    email: Option<String>,
) -> Result<review::ReviewOutcome, String> {
    let root = vault_root_of(&state)?;
    let fallback = match (name, email) {
        (Some(name), Some(email)) => Some(git::Identity { name, email }),
        _ => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        review::review_finish(
            &root,
            &branch,
            &tip,
            &decisions,
            delete_branch,
            fallback.as_ref(),
            &credentials::KeyringStore,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The unfinished decisions of a review branch, as saved (#109).
#[tauri::command]
fn git_review_state_load(
    state: State<'_, AppState>,
    branch: String,
) -> Result<Option<String>, String> {
    review::review_state_load(&vault_root_of(&state)?, &branch)
}

/// Saves (or, with `None`, removes) the unfinished decisions of a review branch (#109).
#[tauri::command]
fn git_review_state_save(
    state: State<'_, AppState>,
    branch: String,
    content: Option<String>,
) -> Result<(), String> {
    review::review_state_save(&vault_root_of(&state)?, &branch, content.as_deref())
}

/// The notes that the last commits deleted (#106).
#[tauri::command]
async fn git_deleted_notes(
    state: State<'_, AppState>,
    commits: usize,
) -> Result<Vec<git::DeletedNote>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::deleted_notes(&root, commits))
        .await
        .map_err(|e| e.to_string())?
}

/// The notes that the last commits added or changed, newest first.
#[tauri::command]
async fn git_recent_notes(
    state: State<'_, AppState>,
    commits: usize,
    limit: usize,
) -> Result<Vec<git::RecentNote>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::recent_notes(&root, commits, limit))
        .await
        .map_err(|e| e.to_string())?
}

/// A note at a commit, or the file on disk for `rev: None` (#105).
#[tauri::command]
async fn git_note_version(
    state: State<'_, AppState>,
    path: String,
    rev: Option<String>,
) -> Result<String, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::note_version(&root, &path, rev.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Stages every change of the vault, or only the notes at `paths`, and commits; returns the
/// commit id. The other changes stay open. The author comes from the Git config, else from `name`
/// and `email` (the settings).
#[tauri::command]
async fn git_vault_commit(
    state: State<'_, AppState>,
    message: Option<String>,
    name: Option<String>,
    email: Option<String>,
    paths: Option<Vec<String>>,
) -> Result<String, String> {
    let root = vault_root_of(&state)?;
    let fallback = match (name, email) {
        (Some(name), Some(email)) => Some(git::Identity { name, email }),
        _ => None,
    };
    tauri::async_runtime::spawn_blocking(move || match paths {
        Some(paths) => {
            git::vault_commit_paths(&root, &paths, message.as_deref(), fallback.as_ref())
        }
        None => git::vault_commit(&root, message.as_deref(), fallback.as_ref()),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Takes the changes of one note back: the saved version returns, a new note is removed. One
/// operation commit, so `undo_vault_operation` undoes it (#319).
#[tauri::command]
async fn git_discard_note(
    state: State<'_, AppState>,
    path: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<git::Operation, String> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    tauri::async_runtime::spawn_blocking(move || git::discard_note(&root, &path, fallback.as_ref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Puts an older version of a note back as one operation commit; the current state is committed
/// first, and `undo_vault_operation` undoes the restore (#324).
#[tauri::command]
async fn git_restore_note(
    state: State<'_, AppState>,
    path: String,
    from: String,
    revision: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<git::Operation, String> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    tauri::async_runtime::spawn_blocking(move || {
        git::restore_note(&root, &path, &from, &revision, fallback.as_ref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Sync: commits open changes, rebases onto the remote branch and pushes (#75).
/// A missing or rejected token gives `auth-required:<host>` / `auth-failed:<host>`.
#[tauri::command]
async fn git_vault_sync(
    state: State<'_, AppState>,
    name: Option<String>,
    email: Option<String>,
) -> Result<gitsync::SyncReport, String> {
    let root = vault_root_of(&state)?;
    let fallback = match (name, email) {
        (Some(name), Some(email)) => Some(git::Identity { name, email }),
        _ => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        gitsync::sync_vault(&root, fallback.as_ref(), &credentials::KeyringStore)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The conflict pair a note belongs to (as the original or the copy); `None` for other notes.
#[tauri::command]
fn conflict_pair(path: String) -> Option<conflict::Pair> {
    conflict::find_pair(Path::new(&path))
}

/// Keeps the text of this note or of the other half of its conflict pair: the original gets the
/// chosen text and the copy moves to `.trash/`. Returns the path of the original.
#[tauri::command]
fn resolve_conflict(
    state: State<'_, AppState>,
    path: String,
    keep: conflict::Keep,
) -> Result<String, String> {
    conflict::resolve(&vault_root_of(&state)?, Path::new(&path), keep).map(|p| path_to_string(&p))
}

/// Creates an empty file inside the vault; refuses to overwrite and paths outside the root.
#[tauri::command]
fn create_file(state: State<'_, AppState>, path: String) -> Result<(), String> {
    fileops::create_file(&vault_root_of(&state)?, Path::new(&path))
}

/// Creates a folder (and its missing parents) inside the vault.
#[tauri::command]
fn create_dir(state: State<'_, AppState>, path: String) -> Result<(), String> {
    fileops::create_dir(&vault_root_of(&state)?, Path::new(&path))
}

/// Renames or moves a file or folder inside the vault and rewrites the links to it in the notes
/// that contain them (one batch). Returns the notes that were rewritten. In a Git vault the
/// operation is one commit (#241).
#[tauri::command]
fn rename_path(
    state: State<'_, AppState>,
    index: State<'_, index::commands::IndexState>,
    from: String,
    to: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<Vec<vault::relink::Change>, String> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    vault::ops::rename(
        &root,
        Path::new(&from),
        Path::new(&to),
        fallback.as_ref(),
        |targets| index.referrers(targets),
    )
}

/// The Git author of the settings, when both parts are set.
fn identity_of(name: Option<String>, email: Option<String>) -> Option<git::Identity> {
    match (name, email) {
        (Some(name), Some(email)) => Some(git::Identity { name, email }),
        _ => None,
    }
}

/// The last vault operation that is not undone yet (#241); `None` without Git.
#[tauri::command]
async fn last_vault_operation(
    state: State<'_, AppState>,
) -> Result<Option<git::Operation>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::last_operation(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// Reverts the last vault operation as a new commit; refused when it conflicts (#241).
#[tauri::command]
async fn undo_vault_operation(
    state: State<'_, AppState>,
    name: Option<String>,
    email: Option<String>,
) -> Result<git::Operation, String> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    tauri::async_runtime::spawn_blocking(move || git::undo_operation(&root, fallback.as_ref()))
        .await
        .map_err(|e| e.to_string())?
}

/// The notes whose links a rename of `from` to `to` would rewrite; changes nothing.
#[tauri::command]
fn relink_preview(
    state: State<'_, AppState>,
    index: State<'_, index::commands::IndexState>,
    from: String,
    to: String,
) -> Result<Vec<vault::relink::Change>, String> {
    Ok(vault::relink::preview(
        &vault_root_of(&state)?,
        Path::new(&from),
        Path::new(&to),
        |targets| index.referrers(targets),
    ))
}

/// The notes an extraction would change; changes nothing.
#[tauri::command]
fn extract_preview(
    state: State<'_, AppState>,
    index: State<'_, index::commands::IndexState>,
    source: String,
    target: String,
    what: vault::composer::What,
    embed: bool,
) -> Result<Vec<vault::composer::Change>, String> {
    vault::composer::preview_extract(
        &vault_root_of(&state)?,
        &source,
        &what,
        &target,
        embed,
        |t| index.referrers(t),
    )
}

/// Moves a selection or a section of `source` into the note `target` (created when missing) and
/// leaves a link or an embed. One batch for the watcher. Returns the notes that changed.
#[tauri::command]
fn extract_text(
    state: State<'_, AppState>,
    index: State<'_, index::commands::IndexState>,
    source: String,
    target: String,
    what: vault::composer::What,
    embed: bool,
    name: Option<String>,
    email: Option<String>,
) -> Result<Vec<vault::composer::Change>, String> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    let summary = format!(
        "extract: {} -> {}",
        vault::ops::display(&root, Path::new(&source)),
        vault::ops::display(&root, Path::new(&target))
    );
    vault::ops::commit_around(
        &root,
        "extraction",
        fallback.as_ref(),
        || {
            vault::composer::extract(&root, &source, &what, &target, embed, |t| {
                index.referrers(t)
            })
        },
        |changes| {
            (
                "extract",
                format!("{summary}, {} notes changed", changes.len()),
            )
        },
    )
}

/// The notes a merge of `source` into `target` would change; changes nothing.
#[tauri::command]
fn merge_preview(
    state: State<'_, AppState>,
    index: State<'_, index::commands::IndexState>,
    source: String,
    target: String,
) -> Result<Vec<vault::composer::Change>, String> {
    vault::composer::preview_merge(&vault_root_of(&state)?, &source, &target, |t| {
        index.referrers(t)
    })
}

/// Appends `source` to `target`, rewrites the links to it and moves it to `.trash/`.
#[tauri::command]
fn merge_note(
    state: State<'_, AppState>,
    index: State<'_, index::commands::IndexState>,
    source: String,
    target: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<Vec<vault::composer::Change>, String> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    let (rel_source, rel_target) = (
        vault::ops::display(&root, Path::new(&source)),
        vault::ops::display(&root, Path::new(&target)),
    );
    vault::ops::commit_around(
        &root,
        "merge",
        fallback.as_ref(),
        || vault::composer::merge(&root, &source, &target, |t| index.referrers(t)),
        |changes| {
            (
                "merge",
                format!(
                    "merge: {rel_source} -> {rel_target}{}",
                    vault::ops::links_suffix(changes.len())
                ),
            )
        },
    )
}

/// Every replacement a find and replace would make, per note; changes nothing (#115).
#[tauri::command]
async fn replace_preview(
    state: State<'_, AppState>,
    options: vault::replace::Options,
) -> Result<Vec<vault::replace::NoteReplacements>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || vault::replace::preview(&root, &options))
        .await
        .map_err(|e| e.to_string())?
}

/// Replaces in the vault as one batch. In a Git repository the open changes are committed first,
/// so that `git revert` undoes the replacement as a whole; a failing commit stops the batch.
#[tauri::command]
async fn replace_apply(
    state: State<'_, AppState>,
    options: vault::replace::Options,
    exclusions: vault::replace::Exclusions,
    name: Option<String>,
    email: Option<String>,
) -> Result<vault::replace::Applied, String> {
    let root = vault_root_of(&state)?;
    let fallback = match (name, email) {
        (Some(name), Some(email)) => Some(git::Identity { name, email }),
        _ => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        vault::replace::apply_with_checkpoint(&root, &options, &exclusions, fallback.as_ref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Turns the plain-text mention of `target` at `line`/`start..end` of the note `source` (both
/// vault-relative) into a `[[link]]`. Refuses when the note changed since the mention was listed.
#[tauri::command]
fn link_mention(
    state: State<'_, AppState>,
    source: String,
    target: String,
    line: usize,
    start: usize,
    end: usize,
    text: String,
) -> Result<(), String> {
    let root = vault_root_of(&state)?;
    let path = root.join(&source);
    let content = std::fs::read_to_string(&path).map_err(|e| format!("{source}: {e}"))?;
    let title = target
        .rsplit('/')
        .next()
        .map(|n| n.rsplit_once('.').map_or(n, |(stem, _)| stem))
        .unwrap_or(&target);
    let linked = vault::mentions::link(&content, line, start, end, &text, title)
        .ok_or_else(|| format!("{source} changed, the mention is gone"))?;
    write::write_text_file(&root, &path, &linked)
}

/// Moves a file or folder to `.trash/` in the vault; returns its new path.
#[tauri::command]
fn trash_path(
    state: State<'_, AppState>,
    path: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<String, String> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    let rel = vault::ops::display(&root, Path::new(&path));
    vault::ops::commit_around(
        &root,
        "delete",
        fallback.as_ref(),
        || {
            let trashed = fileops::trash_path(&root, Path::new(&path))?;
            // The colors of a deleted collection go (#681). The folder is in the trash already:
            // a file that cannot be written must not look like a failed delete.
            if let Err(e) = vault::config::forget_link_colors(&root, &rel) {
                log::warn!("the collection colors of {rel} stayed: {e}");
            }
            Ok(path_to_string(&trashed))
        },
        |_| ("delete", format!("delete: {rel}")),
    )
}

/// Where a new note goes, from `.nixe/config.json` or else `.obsidian/app.json` of the vault.
#[tauri::command]
fn new_note_location(state: State<'_, AppState>) -> Result<fileops::NewNoteLocation, String> {
    Ok(fileops::new_note_location(&vault_root_of(&state)?))
}

/// The template folder from `.nixe/config.json` or else `.obsidian/templates.json` of the vault; `None` when it names none.
#[tauri::command]
fn template_folder(state: State<'_, AppState>) -> Result<Option<String>, String> {
    Ok(fileops::template_folder(&vault_root_of(&state)?))
}

/// The Daily notes settings from `.nixe/config.json`, each missing key from `.obsidian/daily-notes.json`.
#[tauri::command]
fn daily_notes_config(state: State<'_, AppState>) -> Result<fileops::DailyNotesConfig, String> {
    Ok(fileops::daily_notes_config(&vault_root_of(&state)?))
}

/// `language`, `folders` and `files` of `.nixe/config.json` of the vault; empty when it has none.
#[tauri::command]
fn vault_layout(state: State<'_, AppState>) -> Result<vault::config::Layout, String> {
    Ok(vault::config::layout(&vault_root_of(&state)?))
}

/// Sets the folder role `role` on the folder `path` (vault-relative) in `.nixe/config.json` (#446).
#[tauri::command]
fn set_folder_role(
    state: State<'_, AppState>,
    path: String,
    role: String,
    description: Option<String>,
    replace: Option<bool>,
) -> Result<vault::config::Layout, String> {
    let root = vault_root_of(&state)?;
    vault::config::set_folder_role(
        &root,
        &path,
        &role,
        description.as_deref(),
        replace.unwrap_or(false),
    )?;
    Ok(vault::config::layout(&root))
}

/// Removes the role of the folder `path` from `.nixe/config.json` (#446).
#[tauri::command]
fn remove_folder_role(
    state: State<'_, AppState>,
    path: String,
) -> Result<vault::config::Layout, String> {
    let root = vault_root_of(&state)?;
    vault::config::remove_folder_role(&root, &path)?;
    Ok(vault::config::layout(&root))
}

/// Imports the `.obsidian/` settings into `.nixe/` when the vault has no `.nixe/config.json`
/// (#441); the report says what was written. Nothing is committed.
#[tauri::command]
fn import_obsidian_settings(
    state: State<'_, AppState>,
) -> Result<vault::import::ImportReport, String> {
    Ok(vault::import::import_obsidian(&vault_root_of(&state)?))
}

/// Saves pasted bytes as `name` in the attachment folder of `note`; returns the vault-relative path.
#[tauri::command]
fn save_attachment(
    state: State<'_, AppState>,
    note: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    attachments::save_bytes(&vault_root_of(&state)?, Path::new(&note), &name, &bytes)
}

/// Brings a dropped file into the vault (copied into the attachment folder of `note` unless it
/// already lies in the vault); returns the vault-relative path.
#[tauri::command]
fn import_attachment(
    state: State<'_, AppState>,
    note: String,
    source: String,
) -> Result<String, String> {
    attachments::import_file(
        &vault_root_of(&state)?,
        Path::new(&note),
        Path::new(&source),
    )
}

/// How links to notes are written, from `.obsidian/app.json` of the vault.
#[tauri::command]
fn link_format(state: State<'_, AppState>) -> Result<vault::relink::LinkFormat, String> {
    Ok(vault::relink::link_format(&vault_root_of(&state)?))
}

/// The app settings file of the app config directory; `None` when there is none yet.
#[tauri::command]
fn read_app_settings(app: AppHandle) -> Result<Option<String>, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    settings::read_settings(&dir)
}

/// Replaces the app settings file of the app config directory.
#[tauri::command]
fn write_app_settings(app: AppHandle, content: String) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    settings::write_settings(&dir, &content)
}

/// The `.css` files of `kind` (`themes` or `snippets`) in the app config directory (#114); creates the folders.
#[tauri::command]
fn read_appearance(app: AppHandle, kind: String) -> Result<Vec<appearance::CssFile>, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    appearance::ensure_folders(&dir)?;
    appearance::read_css(&dir, &kind)
}

/// The app config directory, where `themes/` and `snippets/` live.
#[tauri::command]
fn appearance_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// The fold state file of the app data directory; `None` when there is none yet.
#[tauri::command]
fn read_folds(app: AppHandle) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    folds::read_folds(&dir)
}

/// Replaces the fold state file of the app data directory.
#[tauri::command]
fn write_folds(app: AppHandle, content: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    folds::write_folds(&dir, &content)
}

/// `.nixe/bookmarks.json` of the open vault, else `.obsidian/bookmarks.json`; `None` when it has none.
#[tauri::command]
fn read_vault_bookmarks(state: State<'_, AppState>) -> Result<Option<String>, String> {
    bookmarks::read_vault(&vault_root_of(&state)?)
}

/// Replaces `.nixe/bookmarks.json` of the open vault (`.nixe/` is created when missing).
#[tauri::command]
fn write_vault_bookmarks(state: State<'_, AppState>, content: String) -> Result<(), String> {
    bookmarks::write_vault(&vault_root_of(&state)?, &content)
}

/// The folders added to the open vault (`.nixe/workspace.json`); `None` when it stores none.
#[tauri::command]
fn read_vault_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<workspace::Workspace>, String> {
    let locations = workspace::Locations::from_app(&app);
    workspace::load_vault(&vault_root_of(&state)?, &locations)
}

/// Stores the folders of `workspace` in `.nixe/workspace.json` of the open vault.
#[tauri::command]
fn write_vault_workspace(
    state: State<'_, AppState>,
    workspace: workspace::Workspace,
) -> Result<(), String> {
    workspace::save_vault(&vault_root_of(&state)?, &workspace)
}

/// The bookmarks file of the app data directory; `None` when there is none yet.
#[tauri::command]
fn read_app_bookmarks(app: AppHandle) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    bookmarks::read_app(&dir)
}

/// Replaces the bookmarks file of the app data directory.
#[tauri::command]
fn write_app_bookmarks(app: AppHandle, content: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    bookmarks::write_app(&dir, &content)
}

/// Shows the user's shortcuts in the native menu: the accelerator per menu item id, `null` for none.
#[tauri::command]
fn set_menu_shortcuts(
    app: AppHandle,
    shortcuts: std::collections::HashMap<String, Option<String>>,
) -> usize {
    #[cfg(desktop)]
    return menu::apply_shortcuts(&app, &menu::clean_shortcuts(shortcuts));
    #[cfg(not(desktop))]
    {
        let _ = (app, shortcuts);
        0
    }
}

/// The Obsidian settings of the open vault, with the file each one comes from.
#[tauri::command]
fn obsidian_settings(state: State<'_, AppState>) -> Result<Vec<settings::ObsidianSetting>, String> {
    Ok(settings::obsidian_settings(&vault_root_of(&state)?))
}

/// False when the file holds bytes that are not UTF-8 (`read_text_file` would replace them).
#[tauri::command]
fn is_utf8_file(path: String) -> bool {
    std::fs::read(&path).is_ok_and(|bytes| std::str::from_utf8(&bytes).is_ok())
}

#[tauri::command]
fn is_file(path: String) -> bool {
    Path::new(&path).is_file()
}

#[tauri::command]
fn is_dir(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// Whether an entry exists at `path`, also one the file tree hides.
#[tauri::command]
fn path_exists(path: String) -> bool {
    fileops::entry_exists(Path::new(&path))
}

/// The entries of one folder of the file tree; without `hidden` no file is left out by its name.
#[tauri::command]
fn list_dir(
    path: String,
    hidden: Option<Vec<String>>,
    show_all: Option<bool>,
) -> Result<Vec<tree::DirEntry>, String> {
    tree::list_dir(
        Path::new(&path),
        &hidden.unwrap_or_default(),
        show_all.unwrap_or(false),
    )
}

/// The sub folders of a folder, for the collections of the Links view.
#[tauri::command]
fn list_folders(path: String) -> Vec<String> {
    tree::list_folders(Path::new(&path))
}

/// Root directory for wiki-absolute links ("/Page/Sub-Page").
///
/// Azure DevOps wikis keep a `.order` file in every folder, so the root is the
/// topmost directory of the contiguous `.order` chain. A `.git` directory stops
/// the search. Without any markers the file's own directory is used.
#[tauri::command]
fn find_wiki_root(path: String) -> String {
    let file_dir = Path::new(&path)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let mut last_order_dir: Option<PathBuf> = None;

    for dir in file_dir.ancestors() {
        let has_order = dir.join(".order").is_file();
        if has_order {
            last_order_dir = Some(dir.to_path_buf());
        } else if last_order_dir.is_some() {
            break;
        }
        if dir.join(".git").exists() {
            return path_to_string(last_order_dir.as_deref().unwrap_or(dir));
        }
    }
    path_to_string(last_order_dir.as_deref().unwrap_or(&file_dir))
}

/// Vault root for an opened file or folder: the topmost ancestor containing `.obsidian/`,
/// else the opened folder. Read-only.
#[tauri::command]
fn find_vault_root(state: State<'_, AppState>, path: String) -> String {
    let root = vault::find_vault_root(Path::new(&path));
    *state.vault_root.lock().unwrap() = dunce::canonicalize(&root).ok();
    path_to_string(&root)
}

/// All files below the vault root (relative, forward slashes), see `vault::list_vault_files`.
#[tauri::command]
fn list_vault_files(root: String) -> Vec<String> {
    vault::list_vault_files(Path::new(&root))
}

/// The names of the saved workspaces (#116).
#[tauri::command]
fn workspace_list(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(workspace::list(&dir))
}

/// A saved workspace: its roots with their kinds.
#[tauri::command]
fn workspace_load(app: AppHandle, name: String) -> Result<workspace::Workspace, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    workspace::load(&dir, &name, &workspace::Locations::from_app(&app))
}

/// Saves a workspace in the app data directory; nothing is written into its folders.
#[tauri::command]
fn workspace_save(app: AppHandle, workspace: workspace::Workspace) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    workspace::save(&dir, &workspace)
}

/// Forgets a saved workspace; its folders stay.
#[tauri::command]
fn workspace_delete(app: AppHandle, name: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    workspace::delete(&dir, &name)
}

/// `workspace` with the folder at `path` added as a root (kind detected); changes nothing on disk.
#[tauri::command]
fn workspace_add_root(
    app: AppHandle,
    mut workspace: workspace::Workspace,
    path: String,
) -> Result<workspace::Workspace, String> {
    workspace.add_root(Path::new(&path), &workspace::Locations::from_app(&app))?;
    Ok(workspace)
}

/// The variable forms in which the folder at `path` could be stored as a root (#498): one per
/// location variable whose folder contains it, the deepest first. Empty for a folder elsewhere.
#[tauri::command]
fn workspace_variable_choices(app: AppHandle, path: String) -> Vec<workspace::VariableChoice> {
    // A folder inside a vault is added as the vault, so the choice is about the vault root.
    let root = vault::find_vault_root(Path::new(&path));
    workspace::Locations::from_app(&app).choices_for(&root)
}

/// `workspace` with the root at `path` renamed (#497): its link prefix, independent of the folder
/// name. Refused when the name clashes with another root or is no valid link prefix.
#[tauri::command]
fn workspace_rename_root(
    mut workspace: workspace::Workspace,
    path: String,
    name: String,
) -> Result<workspace::Workspace, String> {
    workspace.rename_root(&path, &name)?;
    Ok(workspace)
}

/// The own location variables of this device (#495) and the picked OneDrive folder.
#[tauri::command]
fn locations_list(app: AppHandle) -> Result<workspace::OwnLocations, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(workspace::OwnLocations::load(&dir))
}

/// Defines the own variable `name` as an existing absolute folder; `previous` is the name it had
/// before a rename. Stored in the app data directory of this device only.
#[tauri::command]
fn locations_set(
    app: AppHandle,
    name: String,
    path: String,
    previous: Option<String>,
) -> Result<workspace::OwnLocations, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut own = workspace::OwnLocations::load(&dir);
    own.set(&name, &path, previous.as_deref())?;
    own.save(&dir)?;
    Ok(own)
}

/// Forgets the own variable `name`.
#[tauri::command]
fn locations_remove(app: AppHandle, name: String) -> Result<workspace::OwnLocations, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut own = workspace::OwnLocations::load(&dir);
    own.remove(&name);
    own.save(&dir)?;
    Ok(own)
}

/// Stores the OneDrive folder picked among several accounts (`None` forgets the choice).
#[tauri::command]
fn locations_choose_onedrive(
    app: AppHandle,
    path: Option<String>,
) -> Result<workspace::OwnLocations, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut own = workspace::OwnLocations::load(&dir);
    own.onedrive = path;
    own.save(&dir)?;
    Ok(own)
}

/// Resolves link targets of a note in the root `from`; a `Root name:` prefix reaches another root.
/// One entry per target, `None` for a missing or ambiguous note.
#[tauri::command]
async fn workspace_resolve_links(
    workspace: workspace::Workspace,
    from: String,
    targets: Vec<String>,
) -> Result<Vec<Option<workspace::ResolvedLink>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let links = workspace::WorkspaceLinks::new(&workspace);
        targets.iter().map(|t| links.resolve(&from, t)).collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// True when a change at `path` below one of the watched `roots` shows in the file tree: not
/// inside a hidden or skipped folder (judged by the part below the root).
fn shows_in_tree(roots: &[PathBuf], path: &Path) -> bool {
    let rel = roots
        .iter()
        .find_map(|r| path.strip_prefix(r).ok())
        .unwrap_or(path);
    !rel.components().any(|c| {
        let name = c.as_os_str().to_string_lossy();
        name.starts_with('.') || name == "node_modules" || name == "target"
    })
}

/// Watches the further roots of the workspace (recursively) and emits `roots-changed` when a file
/// or folder appears, goes or is renamed, so the file tree follows (#568). An empty list stops it.
#[tauri::command]
fn watch_roots(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<(), String> {
    if paths.is_empty() {
        *state.roots_watcher.lock().unwrap() = None;
        return Ok(());
    }
    let roots: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let watched = roots.clone();
    // A root that is gone is skipped; the others still watch.
    let existing: Vec<PathBuf> = roots.iter().filter(|r| r.exists()).cloned().collect();
    let watch = watcher::watch(
        &existing,
        RecursiveMode::Recursive,
        Duration::from_millis(250),
        move |changed| {
            if changed.iter().any(|p| shows_in_tree(&watched, p)) {
                let _ = app.emit(ROOTS_CHANGED_EVENT, ());
            }
        },
    )
    .map_err(|e| e.to_string())?;
    *state.roots_watcher.lock().unwrap() = Some(watch);
    Ok(())
}

/// Watches a single file. The parent directory is watched (non-recursively) so
/// that editors saving via "write temp file + rename" are detected as well.
#[tauri::command]
fn watch_file(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    let dir = target
        .parent()
        .ok_or("file has no parent directory")?
        .to_path_buf();
    let file_name = target.file_name().map(|n| n.to_os_string());

    let watch = watcher::watch(
        &[dir],
        RecursiveMode::NonRecursive,
        Duration::from_millis(250),
        move |paths| {
            if paths
                .iter()
                .any(|p| p.file_name().map(|n| n.to_os_string()) == file_name)
            {
                let _ = app.emit(FILE_CHANGED_EVENT, &path);
            }
        },
    )
    .map_err(|e| e.to_string())?;

    *state.open_file.lock().unwrap() = dunce::canonicalize(&target).ok();

    // Replacing the old watch drops (and stops) it.
    *state.watcher.lock().unwrap() = Some(watch);
    Ok(())
}

/// The log plugin: `nixe.log` in the app log directory, rotated by size.
#[cfg(desktop)]
fn log_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
    // Stderr only in a debug build: the headless `nixe export` keeps its stderr as it is.
    let mut targets = vec![Target::new(TargetKind::LogDir {
        file_name: Some(logging::LOG_FILE.into()),
    })];
    if cfg!(debug_assertions) {
        targets.push(Target::new(TargetKind::Stderr));
    }
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .targets(targets)
        .rotation_strategy(RotationStrategy::KeepSome(logging::KEEP_FILES))
        .max_file_size(logging::MAX_FILE_BYTES)
        // Everything passes the plugin; `log_start` lowers the level to the one in effect.
        .level(log::LevelFilter::Debug)
        .build()
}

/// Sets the level (`NIXE_LOG`, the `logLevel` setting, else info) and logs the start.
fn log_start(app: &AppHandle) {
    let dir = app.path().app_config_dir().ok();
    let settings = dir
        .as_deref()
        .and_then(|d| settings::read_settings(d).ok().flatten());
    let env = std::env::var(logging::LEVEL_ENV).ok();
    let level = logging::resolve_level(env.as_deref(), settings.as_deref());
    log::set_max_level(level);
    let path = |p: Option<PathBuf>| p.map_or_else(|| "?".into(), |p| path_to_string(&p));
    log::info!(
        "nixe {} on {} {}, log level {level}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    log::info!(
        "config directory {}, data directory {}, log directory {}",
        path(dir),
        path(app.path().app_data_dir().ok()),
        path(app.path().app_log_dir().ok())
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `nixe search …` and friends answer on the terminal and never start the window.
    #[cfg(desktop)]
    if let Some(code) = cli::try_run() {
        std::process::exit(code);
    }

    // Must happen before the single-instance plugin hands control to a running instance.
    #[cfg(desktop)]
    let captured = capture_stdin(&std::env::args().collect::<Vec<_>>());

    let mut builder = tauri::Builder::default();

    // A headless export stays in this process: it neither hands over to a running Nixe nor
    // takes the capture shortcut and tray of it.
    #[cfg(desktop)]
    let alone = cli_export::runs_alone(cli_export::REQUEST.get());

    #[cfg(desktop)]
    if !alone {
        // Must be the first plugin: forwards files from a second launch.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if argv.get(1).is_some_and(|a| a == "export") {
                // A running window opens the print dialog of a PDF without `--out`; the new process
                // ends at once. An export into a file never gets here (`cli_export::runs_alone`).
                let request = cli::data_dir().and_then(|data| {
                    cli::parse_export(&argv[2..], Path::new(&cwd), &data, false)
                        .map_err(|e| log::warn!("export from a second launch refused: {e:?}"))
                        .ok()
                });
                if let Some(request) = request {
                    *app.state::<AppState>().pending_export.lock().unwrap() = Some(request);
                    let _ = app.emit(EXPORT_EVENT, ());
                }
            } else if let Some(path) =
                path_from_args(&argv, Path::new(&cwd), piped::file_path().as_deref())
            {
                queue_file(app, path);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }

    builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .manage(index::commands::IndexState::default());

    #[cfg(desktop)]
    {
        builder = builder
            .manage(terminal::Sessions::default())
            .manage(scripts::Scripts::default());
    }

    // The updater checks only when the user asks (frontend `check()`); nothing runs at startup.
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_clipboard_manager::init());
    }

    #[cfg(desktop)]
    {
        builder = builder.plugin(capture_app::plugin());
    }

    #[cfg(desktop)]
    {
        builder = builder.menu(menu::build).on_menu_event(|app, event| {
            #[cfg(target_os = "macos")]
            if event.id().as_ref() == menu::INSTALL_CLI_ID {
                return cli_install::run(app);
            }
            if event.id().as_ref() == menu::INSTALL_BROWSER_ID {
                return cli_install::run_browser_support(app);
            }
            menu::forward_event(app, event.id().as_ref())
        });
    }

    #[cfg(desktop)]
    let builder = builder.plugin(log_plugin());

    let builder = builder.setup(move |app| {
        log_start(app.handle());
        let cwd = std::env::current_dir().unwrap_or_default();
        let args: Vec<String> = std::env::args().collect();
        let piped = piped::file_path();
        // Only the primary instance gets here (a second one ends in the single-instance plugin):
        // without content of its own, what an earlier run left goes.
        #[cfg(desktop)]
        if !alone && !captured {
            if let Some(piped) = &piped {
                piped::remove(piped);
            }
        }
        #[cfg(desktop)]
        if let Some(request) = cli_export::REQUEST.get() {
            let state = app.state::<AppState>();
            state
                .headless_export
                .store(request.headless, std::sync::atomic::Ordering::SeqCst);
            *state.pending_export.lock().unwrap() = Some(request.clone());
            if request.headless {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
        } else if let Some(path) = path_from_args(&args, &cwd, piped.as_deref()) {
            *app.state::<AppState>().pending_file.lock().unwrap() = Some(path);
        }
        #[cfg(not(desktop))]
        if let Some(path) = path_from_args(&args, &cwd, piped.as_deref()) {
            *app.state::<AppState>().pending_file.lock().unwrap() = Some(path);
        }
        // A shortcut that cannot be registered leaves capture off; the settings page shows why.
        #[cfg(desktop)]
        if !alone {
            if let Err(e) = capture_app::apply(app.handle()) {
                log::warn!("capture shortcut not registered: {e}");
            }
        }
        #[cfg(mobile)]
        if app
            .state::<AppState>()
            .pending_file
            .lock()
            .unwrap()
            .is_none()
        {
            if let Ok(dir) = app.path().app_cache_dir() {
                if let Ok(path) = write_bundled_fixture(&dir) {
                    *app.state::<AppState>().pending_file.lock().unwrap() =
                        Some(path_to_string(&path));
                }
            }
        }
        Ok(())
    });

    // Spike commands (#58 to #60) are reachable only in debug and mobile builds.
    #[cfg(any(debug_assertions, mobile))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        take_pending_file,
        take_pending_export,
        finish_export,
        report_export_note,
        write_export_file,
        #[cfg(desktop)]
        print_export_pdf,
        export_site,
        read_data_uri,
        read_bundled_data_uri,
        read_text_file,
        read_epub,
        read_pdf,
        download_epub,
        read_epub_position,
        write_epub_position,
        read_pdf_position,
        write_pdf_position,
        highlight_add,
        highlight_list,
        highlight_get,
        highlight_set_comment,
        highlight_remove,
        write_text_file,
        replace_text_file,
        create_file,
        create_dir,
        rename_path,
        relink_preview,
        extract_preview,
        extract_text,
        merge_preview,
        merge_note,
        last_vault_operation,
        undo_vault_operation,
        replace_preview,
        replace_apply,
        trash_path,
        conflict_pair,
        resolve_conflict,
        new_note_location,
        template_folder,
        daily_notes_config,
        link_format,
        read_app_settings,
        write_app_settings,
        read_appearance,
        appearance_dir,
        workspace_list,
        workspace_load,
        workspace_save,
        workspace_delete,
        workspace_add_root,
        workspace_variable_choices,
        workspace_rename_root,
        locations_list,
        locations_set,
        locations_remove,
        locations_choose_onedrive,
        workspace_resolve_links,
        read_folds,
        write_folds,
        read_vault_workspace,
        write_vault_workspace,
        read_vault_bookmarks,
        write_vault_bookmarks,
        read_app_bookmarks,
        write_app_bookmarks,
        set_menu_shortcuts,
        obsidian_settings,
        vault_layout,
        set_folder_role,
        remove_folder_role,
        import_obsidian_settings,
        save_attachment,
        import_attachment,
        is_utf8_file,
        is_file,
        is_dir,
        path_exists,
        list_dir,
        list_folders,
        find_wiki_root,
        find_vault_root,
        list_vault_files,
        index::commands::index_start,
        index::commands::index_status,
        index::commands::notes,
        index::commands::note_meta,
        index::commands::backlinks,
        index::commands::related_notes,
        index::commands::unlinked_mentions,
        link_mention,
        index::commands::tags,
        index::commands::notes_by_property,
        index::commands::base_views,
        index::commands::base_query,
        index::commands::link_reader_notes,
        links::cards::open_link_archive,
        #[cfg(desktop)]
        links::manage::link_target,
        #[cfg(desktop)]
        links::manage::move_link_archive,
        #[cfg(desktop)]
        links::manage::trash_link_archive,
        #[cfg(desktop)]
        links::collections::link_colors,
        #[cfg(desktop)]
        links::collections::set_link_color,
        #[cfg(desktop)]
        links::collections::collection_contents,
        #[cfg(desktop)]
        links::collections::dissolve_collection,
        index::commands::search_notes,
        index::commands::workspace_index,
        index::commands::search_workspace,
        index::commands::workspace_notes,
        index::commands::vault_health,
        index::commands::check_dead_links,
        #[cfg(desktop)]
        links::render::clip_link,
        watch_file,
        watch_roots,
        git_vault_status,
        git_gitignore_missing,
        git_gitignore_add,
        git_gitignore_dismiss,
        git_vault_commit,
        git_discard_note,
        git_restore_note,
        git_note_history,
        git_note_version,
        git_deleted_notes,
        git_recent_notes,
        git_changes_between,
        git_rev_at,
        git_vault_log,
        git_review_branches,
        git_review_changes,
        git_review_hunks,
        git_review_finish,
        git_review_state_load,
        git_review_state_save,
        git_vault_sync,
        logging::log_command_error,
        logging::log_write,
        logging::log_path,
        logging::log_read,
        logging::log_set_level,
        credentials::git_token_status,
        credentials::git_token_set,
        credentials::git_token_delete,
        gitclone::git_clone_vault,
        gitclone::git_clone_cancel,
        gitprovider::git_set_hosts,
        gitprovider::git_provider_available,
        gitprovider::git_provider_login,
        gitprovider::git_provider_cancel,
        capture_app::capture_save,
        capture_app::capture_save_link,
        capture_app::capture_note_names,
        capture_app::capture_link_title,
        capture_app::capture_hide,
        capture_app::capture_apply,
        gitsync::git_clone,
        gitsync::git_spike_edit,
        gitsync::git_commit,
        gitsync::git_pull_rebase,
        gitsync::git_push,
        notes::notes_list,
        notes::notes_read,
        notes::notes_write,
        notes::spike_external_path,
        notes::spike_external_read,
        notes::spike_external_write,
        #[cfg(desktop)]
        terminal::terminal_preset_check,
        #[cfg(desktop)]
        terminal::terminal_open,
        #[cfg(desktop)]
        terminal::terminal_attach,
        #[cfg(desktop)]
        terminal::terminal_write,
        #[cfg(desktop)]
        terminal::terminal_resize,
        #[cfg(desktop)]
        terminal::terminal_close,
        #[cfg(desktop)]
        scripts::scripts_list,
        #[cfg(desktop)]
        scripts::script_trust,
        #[cfg(desktop)]
        scripts::script_run,
        #[cfg(desktop)]
        scripts::script_stop,
        #[cfg(desktop)]
        scripts::trigger::script_trigger_offered,
        #[cfg(desktop)]
        scripts::trigger::script_trigger_run_offered
    ]);
    #[cfg(not(any(debug_assertions, mobile)))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        take_pending_file,
        take_pending_export,
        finish_export,
        report_export_note,
        write_export_file,
        #[cfg(desktop)]
        print_export_pdf,
        export_site,
        read_data_uri,
        read_bundled_data_uri,
        read_text_file,
        read_epub,
        read_pdf,
        download_epub,
        read_epub_position,
        write_epub_position,
        read_pdf_position,
        write_pdf_position,
        highlight_add,
        highlight_list,
        highlight_get,
        highlight_set_comment,
        highlight_remove,
        write_text_file,
        replace_text_file,
        create_file,
        create_dir,
        rename_path,
        relink_preview,
        extract_preview,
        extract_text,
        merge_preview,
        merge_note,
        last_vault_operation,
        undo_vault_operation,
        replace_preview,
        replace_apply,
        trash_path,
        conflict_pair,
        resolve_conflict,
        new_note_location,
        template_folder,
        daily_notes_config,
        link_format,
        read_app_settings,
        write_app_settings,
        read_appearance,
        appearance_dir,
        workspace_list,
        workspace_load,
        workspace_save,
        workspace_delete,
        workspace_add_root,
        workspace_variable_choices,
        workspace_rename_root,
        workspace_resolve_links,
        read_folds,
        write_folds,
        read_vault_workspace,
        write_vault_workspace,
        read_vault_bookmarks,
        write_vault_bookmarks,
        read_app_bookmarks,
        write_app_bookmarks,
        set_menu_shortcuts,
        obsidian_settings,
        vault_layout,
        set_folder_role,
        remove_folder_role,
        import_obsidian_settings,
        save_attachment,
        import_attachment,
        is_utf8_file,
        is_file,
        is_dir,
        path_exists,
        list_dir,
        list_folders,
        find_wiki_root,
        find_vault_root,
        list_vault_files,
        index::commands::index_start,
        index::commands::index_status,
        index::commands::notes,
        index::commands::note_meta,
        index::commands::backlinks,
        index::commands::related_notes,
        index::commands::unlinked_mentions,
        link_mention,
        index::commands::tags,
        index::commands::notes_by_property,
        index::commands::base_views,
        index::commands::base_query,
        index::commands::link_reader_notes,
        links::cards::open_link_archive,
        #[cfg(desktop)]
        links::manage::link_target,
        #[cfg(desktop)]
        links::manage::move_link_archive,
        #[cfg(desktop)]
        links::manage::trash_link_archive,
        #[cfg(desktop)]
        links::collections::link_colors,
        #[cfg(desktop)]
        links::collections::set_link_color,
        #[cfg(desktop)]
        links::collections::collection_contents,
        #[cfg(desktop)]
        links::collections::dissolve_collection,
        index::commands::search_notes,
        index::commands::workspace_index,
        index::commands::search_workspace,
        index::commands::workspace_notes,
        index::commands::vault_health,
        index::commands::check_dead_links,
        #[cfg(desktop)]
        links::render::clip_link,
        watch_file,
        watch_roots,
        git_vault_status,
        git_gitignore_missing,
        git_gitignore_add,
        git_gitignore_dismiss,
        git_vault_commit,
        git_discard_note,
        git_restore_note,
        git_note_history,
        git_note_version,
        git_deleted_notes,
        git_recent_notes,
        git_changes_between,
        git_rev_at,
        git_vault_log,
        git_review_branches,
        git_review_changes,
        git_review_hunks,
        git_review_finish,
        git_review_state_load,
        git_review_state_save,
        git_vault_sync,
        logging::log_command_error,
        logging::log_write,
        logging::log_path,
        logging::log_read,
        logging::log_set_level,
        credentials::git_token_status,
        credentials::git_token_set,
        credentials::git_token_delete,
        gitclone::git_clone_vault,
        gitclone::git_clone_cancel,
        gitprovider::git_set_hosts,
        gitprovider::git_provider_available,
        gitprovider::git_provider_login,
        gitprovider::git_provider_cancel,
        capture_app::capture_save,
        capture_app::capture_save_link,
        capture_app::capture_note_names,
        capture_app::capture_link_title,
        capture_app::capture_hide,
        capture_app::capture_apply,
        #[cfg(desktop)]
        terminal::terminal_preset_check,
        #[cfg(desktop)]
        terminal::terminal_open,
        #[cfg(desktop)]
        terminal::terminal_attach,
        #[cfg(desktop)]
        terminal::terminal_write,
        #[cfg(desktop)]
        terminal::terminal_resize,
        #[cfg(desktop)]
        terminal::terminal_close,
        #[cfg(desktop)]
        scripts::scripts_list,
        #[cfg(desktop)]
        scripts::script_trust,
        #[cfg(desktop)]
        scripts::script_run,
        #[cfg(desktop)]
        scripts::script_stop,
        #[cfg(desktop)]
        scripts::trigger::script_trigger_offered,
        #[cfg(desktop)]
        scripts::trigger::script_trigger_run_offered
    ]);

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building nixe");

    app.run(move |_app, _event| {
        // No child process outlives the app.
        #[cfg(desktop)]
        if let tauri::RunEvent::Exit = &_event {
            if let Some(sessions) = _app.try_state::<terminal::Sessions>() {
                sessions.close_all();
            }
            // Running scripts are asked to stop: the runner then ends the process tree of the agent.
            if let Some(scripts) = _app.try_state::<scripts::Scripts>() {
                scripts.stop_all();
            }
        }
        // Piped content does not outlive the app. A headless export leaves that of a running one.
        #[cfg(desktop)]
        if let tauri::RunEvent::Exit = &_event {
            if !alone {
                if let Some(piped) = piped::file_path() {
                    piped::remove(&piped);
                }
            }
        }
        // macOS delivers files opened via Finder / file association as an event.
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = &_event {
            if let Some(path) = urls.iter().find_map(|url| url.to_file_path().ok()) {
                queue_file(_app, path_to_string(&path));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_change_in_a_hidden_or_skipped_folder_is_not_in_the_tree() {
        let roots = [PathBuf::from("/home/u/.books")];
        assert!(super::shows_in_tree(
            &roots,
            Path::new("/home/u/.books/a.epub")
        ));
        assert!(super::shows_in_tree(
            &roots,
            Path::new("/home/u/.books/s/a.epub")
        ));
        assert!(!super::shows_in_tree(
            &roots,
            Path::new("/home/u/.books/.git/x")
        ));
        assert!(!super::shows_in_tree(
            &roots,
            Path::new("/home/u/.books/node_modules/x")
        ));
    }
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    fn temp_dir(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-test-{name}-"))
    }

    #[test]
    fn wiki_root_is_topmost_order_dir() {
        let root = temp_dir("order");
        let sub = root.join("wiki").join("Architektur");
        fs::create_dir_all(&sub).unwrap();
        fs::write(root.join("wiki/.order"), "").unwrap();
        fs::write(sub.join(".order"), "").unwrap();
        let file = sub.join("Overview.md");
        assert_eq!(
            find_wiki_root(path_to_string(&file)),
            path_to_string(&root.join("wiki"))
        );
    }

    #[test]
    fn wiki_root_stops_at_git_dir() {
        let root = temp_dir("git");
        let sub = root.join("docs");
        fs::create_dir_all(sub.join("deep")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        let file = sub.join("deep/a.md");
        assert_eq!(find_wiki_root(path_to_string(&file)), path_to_string(&root));
    }

    #[test]
    fn cli_args_resolve_relative_files() {
        let root = temp_dir("args");
        fs::write(root.join("README.md"), "# hi").unwrap();
        let args = vec![
            "nixe".into(),
            "--verbose".into(),
            "missing.md".into(),
            "README.md".into(),
        ];
        assert_eq!(
            path_from_args(&args, &root, None),
            Some(path_to_string(&root.join("README.md")))
        );
        let args = vec!["nixe".into(), ".".into()];
        assert_eq!(
            path_from_args(&args, &root, None),
            Some(path_to_string(&root))
        );
    }

    #[test]
    fn export_files_are_written_below_new_folders() {
        let dir = temp_dir("export");
        let file = dir.join("out/deep/note.html");
        write_export(&file, b"<p>x</p>").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "<p>x</p>");
        write_export(&file, b"y").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "y");
    }

    #[test]
    fn images_become_data_uris_and_other_files_do_not() {
        assert_eq!(
            data_uri(Path::new("a/B.PNG"), b"hi").as_deref(),
            Some("data:image/png;base64,aGk=")
        );
        assert!(data_uri(Path::new("notes.md"), b"hi").is_none());
        assert!(read_data_uri("/definitely/missing.png".into()).is_none());
    }

    #[test]
    fn dash_argument_resolves_to_captured_stdin() {
        let root = temp_dir("stdin");
        let args = vec!["nixe".into(), "-".into()];
        let file = root.join("nixe-stdin/stdin.md");
        assert_eq!(path_from_args(&args, &root, Some(&file)), None);
        piped::write(&file, b"# piped").unwrap();
        assert_eq!(
            path_from_args(&args, &root, Some(&file)),
            Some(path_to_string(&file))
        );
        assert_eq!(path_from_args(&args, &root, None), None);
    }

    #[cfg(unix)]
    #[test]
    fn dash_argument_does_not_follow_a_symlink() {
        let root = temp_dir("stdin-link");
        let target = root.join("secret.md");
        fs::write(&target, "secret").unwrap();
        let file = root.join("stdin.md");
        std::os::unix::fs::symlink(&target, &file).unwrap();
        let args = vec!["nixe".into(), "-".into()];
        assert_eq!(path_from_args(&args, &root, Some(&file)), None);
    }

    #[test]
    fn bundled_fixture_contains_mermaid_and_math() {
        let base = temp_dir("fixture");
        let dir = base.join("cache");
        let path = write_bundled_fixture(&dir).unwrap();
        let text = fs::read_to_string(path).unwrap();
        assert!(text.contains("```mermaid"));
        assert!(text.contains("$$"));
    }
}
