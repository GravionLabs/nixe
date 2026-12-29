//! No command waits for the vault lock (#1588) on the main thread. Tauri runs a plain
//! `#[tauri::command] fn` there, so a wait of up to 30 s for the lock would freeze the UI; an
//! `async fn` (with `command_error::blocking`) and a `#[tauri::command(async)]` run elsewhere. The
//! test reads the sources: a synchronous command whose body calls a writer that takes the lock
//! fails it.

use std::path::Path;

/// The calls that take the vault lock and may wait for it.
const LOCK_TAKERS: &[&str] = &[
    "sync_vault(",
    "vault_commit(",
    "vault_commit_paths(",
    "checkpoint(",
    "commit_operation",
    "undo_operation(",
    "discard_note(",
    "restore_note(",
    "commit_around(",
    "commit_around_done(",
    "apply_with_checkpoint(",
    "ops::rename(",
    "ops::rename_operation(",
    "ops::rename_role_folder(",
    "retag::rename_tag(",
    "_in_git(",
    "review_finish(",
];

/// The synchronous commands of a source text whose body calls one of [`LOCK_TAKERS`].
fn sync_lock_takers(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        if line.trim() != "#[tauri::command]" {
            continue;
        }
        let Some(head) = lines.by_ref().find(|l| l.contains("fn ")) else {
            break;
        };
        let name = head.split("fn ").nth(1).unwrap();
        let name = name.split(['(', '<']).next().unwrap().to_string();
        // The body ends at the first `}` in the column of the function.
        let indent = head.len() - head.trim_start().len();
        let end = format!("{}}}", " ".repeat(indent));
        let body: Vec<&str> = lines.by_ref().take_while(|l| *l != end).collect();
        if !head.contains("async fn ")
            && body
                .iter()
                .any(|l| LOCK_TAKERS.iter().any(|t| l.contains(t)))
        {
            out.push(name);
        }
    }
    out
}

fn sync_lock_takers_in(dir: &Path, out: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sync_lock_takers_in(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            // Not the tests, whose texts may hold commands.
            let code = text.split("\n#[cfg(test)]\nmod tests").next().unwrap();
            out.extend(sync_lock_takers(code));
        }
    }
}

#[test]
fn the_scan_finds_a_sync_command_that_takes_the_vault_lock() {
    // `@` for `#`, so that the scan of the sources does not find this text.
    let text = "\
@[tauri::command]
pub(crate) fn trash_path(state: State<'_, AppState>) -> Result<String, CommandError> {
    (vault::ops::commit_around(
        &root,
        \"delete\",
        None,
        || Ok(()),
        |_| (\"delete\", s),
    ))
    .map_err(CommandError::from)
}

@[tauri::command]
pub(crate) async fn rename_path(state: State<'_, AppState>) -> Result<(), CommandError> {
    blocking(move || vault::ops::rename(&root, from, to, None, referrers)).await
}

@[tauri::command]
pub(crate) fn relink_preview(state: State<'_, AppState>) -> Vec<Change> {
    vault::relink::preview(&root, from, to, |t| index.referrers(t))
}
"
    .replace('@', "#");
    assert_eq!(sync_lock_takers(&text), vec!["trash_path".to_string()]);
}

#[test]
fn no_command_waits_for_the_vault_lock_on_the_main_thread() {
    let mut found = Vec::new();
    sync_lock_takers_in(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut found,
    );
    assert!(
        found.is_empty(),
        "synchronous commands that take the vault lock (make them async and run the work \
         through `command_error::blocking`): {found:?}"
    );
}
