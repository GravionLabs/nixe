//! Commands on files and folders: read, write, create, rename, trash, list and find the root.

use crate::command_error::CommandError;
use std::path::{Path, PathBuf};

use tauri::State;

use super::vault_git::identity_of;
use crate::*;

#[tauri::command]
pub(crate) fn read_text_file(path: String) -> Result<String, CommandError> {
    let bytes = std::fs::read(&path).map_err(|e| CommandError::read(format!("{path}: {e}")))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// `read_text_file` of a file of the open vault; any other path is refused, links resolved.
#[tauri::command]
pub(crate) async fn read_vault_file(
    state: State<'_, AppState>,
    path: String,
) -> Result<String, CommandError> {
    let root = vault_root_of(&state)?;
    crate::command_error::blocking(move || fileops::read_file(&root, Path::new(&path))).await
}

/// Atomically writes a note or a base. The backend decides what may be written: a Markdown or
/// `.base` file below the vault root, or a Markdown file in the folder of the open note. The
/// caller cannot name the root.
#[tauri::command]
pub(crate) fn write_text_file(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> Result<(), CommandError> {
    let vault = state.vault_root.lock().unwrap().clone();
    let open = state.open_file.lock().unwrap().clone();
    let root = write::editor_write_root(vault.as_deref(), open.as_deref(), Path::new(&path))?;
    (write::write_text_file(&root, Path::new(&path), &content)).map_err(CommandError::from)
}

/// `write_text_file` for an existing note, only while it still holds `expected`.
#[tauri::command]
pub(crate) fn replace_text_file(
    state: State<'_, AppState>,
    path: String,
    expected: String,
    content: String,
) -> Result<(), CommandError> {
    let vault = state.vault_root.lock().unwrap().clone();
    let open = state.open_file.lock().unwrap().clone();
    let root = write::editor_write_root(vault.as_deref(), open.as_deref(), Path::new(&path))?;
    (write::replace_text_file(&root, Path::new(&path), &expected, &content))
        .map_err(CommandError::from)
}

/// The vault root the file operations are confined to.
pub(crate) fn vault_root_of(state: &State<'_, AppState>) -> Result<PathBuf, String> {
    state
        .vault_root
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "no vault is open".to_string())
}

/// The `referrers` of the index for a vault operation on the blocking pool, where the `State` of
/// the command cannot go: an operation may wait for the vault lock, never on the main thread
/// (#1588). `None` (scan the vault) while the index is missing, as `IndexState::referrers`.
pub(crate) fn referrers_of(app: tauri::AppHandle) -> impl Fn(&[String]) -> Option<Vec<String>> {
    use tauri::Manager;
    move |targets| {
        app.try_state::<index::commands::IndexState>()?
            .referrers(targets)
    }
}

/// The conflict pair a note belongs to (as the original or the copy); `None` for other notes.
#[tauri::command]
pub(crate) fn conflict_pair(path: String) -> Option<conflict::Pair> {
    conflict::find_pair(Path::new(&path))
}

/// Keeps the text of this note or of the other half of its conflict pair: the original gets the
/// chosen text and the copy moves to `.trash/`. Returns the path of the original.
#[tauri::command]
pub(crate) fn resolve_conflict(
    state: State<'_, AppState>,
    path: String,
    keep: conflict::Keep,
) -> Result<String, CommandError> {
    (conflict::resolve(&vault_root_of(&state)?, Path::new(&path), keep).map(|p| path_to_string(&p)))
        .map_err(CommandError::from)
}

/// Creates an empty file inside the vault; refuses to overwrite and paths outside the root.
#[tauri::command]
pub(crate) fn create_file(state: State<'_, AppState>, path: String) -> Result<(), CommandError> {
    (fileops::create_file(&vault_root_of(&state)?, Path::new(&path))).map_err(CommandError::from)
}

/// Creates a folder (and its missing parents) inside the vault.
#[tauri::command]
pub(crate) fn create_dir(state: State<'_, AppState>, path: String) -> Result<(), CommandError> {
    (fileops::create_dir(&vault_root_of(&state)?, Path::new(&path))).map_err(CommandError::from)
}

/// Renames or moves a file or folder inside the vault and rewrites the links to it in the notes
/// that contain them (one batch). Returns the notes that were rewritten. In a Git vault the
/// operation is one commit (#241).
/// Runs on the blocking pool: it may wait for the vault lock (#1588).
#[tauri::command]
pub(crate) async fn rename_path(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    from: String,
    to: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<Vec<vault::relink::Change>, CommandError> {
    let root = vault_root_of(&state)?;
    rename_in_vault(root, from, to, identity_of(name, email), referrers_of(app)).await
}

/// [`vault::ops::rename`] on the blocking pool: the thread that awaits it stays free (#1647).
async fn rename_in_vault(
    root: PathBuf,
    from: String,
    to: String,
    fallback: Option<git::Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>> + Send + 'static,
) -> Result<Vec<vault::relink::Change>, CommandError> {
    crate::command_error::blocking(move || {
        vault::ops::rename(
            &root,
            Path::new(&from),
            Path::new(&to),
            fallback.as_ref(),
            referrers,
        )
    })
    .await
}

/// Moves a file or folder to `.trash/` in the vault; returns its new path. Runs on the blocking
/// pool: it may wait for the vault lock (#1588).
#[tauri::command]
pub(crate) async fn trash_path(
    state: State<'_, AppState>,
    path: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<String, CommandError> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    crate::command_error::blocking(move || trash_in_git(&root, &path, fallback.as_ref())).await
}

/// [`fileops::trash_path`] as one operation: in a Git vault one commit.
fn trash_in_git(
    root: &Path,
    path: &str,
    fallback: Option<&git::Identity>,
) -> Result<String, String> {
    let rel = vault::ops::display(root, Path::new(path));
    vault::ops::commit_around(
        root,
        "delete",
        fallback,
        || {
            let trashed = fileops::trash_path(root, Path::new(path))?;
            // The colors of a deleted collection go (#681). The folder is in the trash already:
            // a file that cannot be written must not look like a failed delete.
            if let Err(e) = vault::config::forget_link_colors(root, &rel) {
                log::warn!("the collection colors of {rel} stayed: {e}");
            }
            Ok(path_to_string(&trashed))
        },
        |_| ("delete", format!("delete: {rel}")),
    )
}

/// False when the file holds bytes that are not UTF-8 (`read_text_file` would replace them).
#[tauri::command]
pub(crate) fn is_utf8_file(path: String) -> bool {
    std::fs::read(&path).is_ok_and(|bytes| std::str::from_utf8(&bytes).is_ok())
}

#[tauri::command]
pub(crate) fn is_file(path: String) -> bool {
    Path::new(&path).is_file()
}

#[tauri::command]
pub(crate) fn is_dir(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// Whether an entry exists at `path`, also one the file tree hides.
#[tauri::command]
pub(crate) fn path_exists(path: String) -> bool {
    fileops::entry_exists(Path::new(&path))
}

/// The entries of one folder of the file tree; without `hidden` no file is left out by its name.
/// `inbox` names the inbox folder, which is always listed with its images.
#[tauri::command]
pub(crate) fn list_dir(
    path: String,
    hidden: Option<Vec<String>>,
    show_all: Option<bool>,
    inbox: Option<tree::Inbox>,
) -> Result<Vec<tree::DirEntry>, CommandError> {
    (tree::list_dir(
        Path::new(&path),
        &hidden.unwrap_or_default(),
        show_all.unwrap_or(false),
        inbox.as_ref(),
    ))
    .map_err(CommandError::read)
}

/// The sub folders of a folder, for the collections of the Links view.
#[tauri::command]
pub(crate) fn list_folders(path: String) -> Vec<String> {
    tree::list_folders(Path::new(&path))
}

/// Root directory for wiki-absolute links ("/Page/Sub-Page").
///
/// Azure DevOps wikis keep a `.order` file in every folder, so the root is the
/// topmost directory of the contiguous `.order` chain. A `.git` directory stops
/// the search. Without any markers the file's own directory is used.
#[tauri::command]
pub(crate) fn find_wiki_root(path: String) -> String {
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
pub(crate) fn find_vault_root(
    _app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> String {
    let root = vault::find_vault_root(Path::new(&path));
    *state.vault_root.lock().unwrap() = dunce::canonicalize(&root).ok();
    // A vault that opens takes the links shared from the share sheet (#945).
    #[cfg(mobile)]
    crate::clip_shared_links(&_app);
    path_to_string(&root)
}

/// All files below the vault root (relative, forward slashes), see `vault::list_vault_files`.
/// Walks the vault on the blocking pool (#1647).
#[tauri::command]
pub(crate) async fn list_vault_files(root: String) -> Result<Vec<String>, CommandError> {
    crate::command_error::blocking(move || Ok(vault::list_vault_files(Path::new(&root)))).await
}

#[cfg(test)]
mod tests {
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

    /// The thread that awaits a rename keeps running other work while the vault is rewritten
    /// (#1647): a single-threaded runtime stands in for the main thread of the app.
    #[test]
    fn a_rename_in_a_vault_of_5000_notes_leaves_the_awaiting_thread_free() {
        let dir = temp_dir("rename-5000");
        let root = dunce::canonicalize(&*dir).unwrap();
        for i in 0..5000 {
            fs::write(root.join(format!("note {i}.md")), "See [[Target]].\n").unwrap();
        }
        fs::write(root.join("Target.md"), "# Target\n").unwrap();
        let from = path_to_string(&root.join("Target.md"));
        let to = path_to_string(&root.join("Renamed.md"));

        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let (changes, ticks) = runtime.block_on(async {
            let rename = rename_in_vault(root.clone(), from, to, None, |_: &[String]| None);
            tokio::pin!(rename);
            let mut ticks = 0_u64;
            loop {
                tokio::select! {
                    biased;
                    changes = &mut rename => break (changes, ticks),
                    // The pause keeps the loop from taking a core from the parallel tests.
                    () = tokio::task::yield_now() => {
                        ticks += 1;
                        std::thread::sleep(std::time::Duration::from_millis(1));
                    }
                }
            }
        });

        assert_eq!(changes.unwrap().len(), 5000);
        assert!(
            ticks > 0,
            "the awaiting thread was blocked for the whole rename"
        );
        assert_eq!(
            fs::read_to_string(root.join("note 4999.md")).unwrap(),
            "See [[Renamed]].\n"
        );
    }
}
