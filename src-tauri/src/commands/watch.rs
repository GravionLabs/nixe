//! Commands that watch the open file and the further roots of the workspace.

use crate::command_error::CommandError;
use crate::{watcher, AppState, FILE_CHANGED_EVENT, ROOTS_CHANGED_EVENT};
use notify::RecursiveMode;
use std::path::{Path, PathBuf};
use std::time::Duration;

use tauri::{AppHandle, Emitter, State};

use crate::access::Access;

/// True when a change at `path` below one of the watched `roots` shows in the file tree: not
/// inside a hidden or skipped folder (judged by the part below the root).
pub(crate) fn shows_in_tree(roots: &[PathBuf], path: &Path) -> bool {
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
pub(crate) fn watch_roots(
    app: AppHandle,
    state: State<'_, AppState>,
    access: State<'_, Access>,
    mut paths: Vec<String>,
) -> Result<(), CommandError> {
    paths.retain(|path| access.covers_folder(Path::new(path)));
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
        move |batch| {
            // With lost events anything may have appeared or gone.
            if batch.rescan || batch.paths.iter().any(|p| shows_in_tree(&watched, p)) {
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
pub(crate) fn watch_file(
    app: AppHandle,
    state: State<'_, AppState>,
    access: State<'_, Access>,
    path: String,
) -> Result<(), CommandError> {
    // The folder of the watched note may be written, so only a readable file is watched.
    access.readable(Path::new(&path))?;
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
        move |batch| {
            // With lost events the file may have changed; reading it again tells.
            if batch.rescan
                || batch
                    .paths
                    .iter()
                    .any(|p| p.file_name().map(|n| n.to_os_string()) == file_name)
            {
                let _ = app.emit(FILE_CHANGED_EVENT, &path);
            }
        },
    )
    .map_err(|e| e.to_string())?;

    *state.open_file.lock().unwrap() = dunce::canonicalize(&target)
        .ok()
        .filter(|file| crate::write::is_note(file));

    // Replacing the old watch drops (and stops) it.
    *state.watcher.lock().unwrap() = Some(watch);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_in_a_hidden_or_skipped_folder_is_not_in_the_tree() {
        let roots = [PathBuf::from("/home/u/.books")];
        assert!(shows_in_tree(&roots, Path::new("/home/u/.books/a.epub")));
        assert!(shows_in_tree(&roots, Path::new("/home/u/.books/s/a.epub")));
        assert!(!shows_in_tree(&roots, Path::new("/home/u/.books/.git/x")));
        assert!(!shows_in_tree(
            &roots,
            Path::new("/home/u/.books/node_modules/x")
        ));
    }
}
