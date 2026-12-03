//! Commands of the Git state of the vault: status, history, review, commit and sync.

use tauri::State;

use super::files::vault_root_of;
use crate::*;

/// Git state of the vault; `None` when the vault is no Git repository.
#[tauri::command]
pub(crate) async fn git_vault_status(
    state: State<'_, AppState>,
) -> Result<Option<git::GitStatus>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::vault_status(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// The standard `.gitignore` entries the vault lacks; null without a repository (#443).
#[tauri::command]
pub(crate) async fn git_gitignore_missing(
    state: State<'_, AppState>,
) -> Result<Option<Vec<String>>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::gitignore_missing(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// Appends the missing entries to the `.gitignore` of the vault (#443).
#[tauri::command]
pub(crate) async fn git_gitignore_add(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::gitignore_add(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// Hides the `.gitignore` hint for this vault (#443).
#[tauri::command]
pub(crate) async fn git_gitignore_dismiss(state: State<'_, AppState>) -> Result<(), String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::gitignore_dismiss(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// The commits that touched a note, newest first, following renames (#105).
#[tauri::command]
pub(crate) async fn git_note_history(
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
pub(crate) async fn git_changes_between(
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
pub(crate) async fn git_rev_at(
    state: State<'_, AppState>,
    time: i64,
) -> Result<Option<String>, String> {
    let root = vault_root_of(&state)?;
    tauri::async_runtime::spawn_blocking(move || git::rev_at(&root, time))
        .await
        .map_err(|e| e.to_string())?
}

/// The commits of the vault, newest first, for the version picker (#321).
#[tauri::command]
pub(crate) async fn git_vault_log(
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
pub(crate) async fn git_review_branches(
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
pub(crate) async fn git_review_changes(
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
pub(crate) async fn git_review_hunks(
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
pub(crate) async fn git_review_finish(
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
pub(crate) fn git_review_state_load(
    state: State<'_, AppState>,
    branch: String,
) -> Result<Option<String>, String> {
    review::review_state_load(&vault_root_of(&state)?, &branch)
}

/// Saves (or, with `None`, removes) the unfinished decisions of a review branch (#109).
#[tauri::command]
pub(crate) fn git_review_state_save(
    state: State<'_, AppState>,
    branch: String,
    content: Option<String>,
) -> Result<(), String> {
    review::review_state_save(&vault_root_of(&state)?, &branch, content.as_deref())
}

/// The notes that the last commits deleted (#106).
#[tauri::command]
pub(crate) async fn git_deleted_notes(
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
pub(crate) async fn git_recent_notes(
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
pub(crate) async fn git_note_version(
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
pub(crate) async fn git_vault_commit(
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
pub(crate) async fn git_discard_note(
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
pub(crate) async fn git_restore_note(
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
pub(crate) async fn git_vault_sync(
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

/// The Git author of the settings, when both parts are set.
pub(crate) fn identity_of(name: Option<String>, email: Option<String>) -> Option<git::Identity> {
    match (name, email) {
        (Some(name), Some(email)) => Some(git::Identity { name, email }),
        _ => None,
    }
}
