//! What `watch` reads from the index about one batch: which removed and created file are a
//! rename, and whether the batch can be applied by the named files alone or needs a walk.

use std::collections::HashMap;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension};

use super::watch::{ChangeKind, VaultChange};
use crate::vault::{vault_file, VaultFile};

/// The indexed text of the note at `path`; `None` for a file that is no indexed note.
fn indexed_text(conn: &Connection, path: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT f.body FROM notes n JOIN notes_fts f ON f.rowid = n.id WHERE n.path = ?1",
        [path],
        |r| r.get(0),
    )
    .optional()
}

/// The created files that are a removed one under a new path, as new path to old path. Both come
/// with their stamps. A file that is gone cannot be read any more, so the index says what it was:
/// the text of a note, else (an empty file, no note) the modification time, which a move keeps.
/// A pair counts only when neither side matches another file of the batch.
pub(super) fn moved_files(
    conn: &Connection,
    root: &Path,
    removed: &[(String, (i64, i64))],
    created: &[(String, (i64, i64))],
) -> rusqlite::Result<HashMap<String, String>> {
    let mut pairs: Vec<(&str, &str)> = Vec::new();
    for (new, (size, mtime)) in created {
        let mut text = None;
        for (old, (_, old_mtime)) in removed.iter().filter(|(_, (s, _))| s == size) {
            let same = match indexed_text(conn, old)? {
                Some(before) if *size > 0 => {
                    let now = text.get_or_insert_with(|| {
                        std::fs::read(root.join(new))
                            .ok()
                            .map(|b| String::from_utf8_lossy(&b).into_owned())
                    });
                    now.as_deref() == Some(before.as_str())
                }
                _ => old_mtime == mtime,
            };
            if same {
                pairs.push((new, old));
            }
        }
    }
    let mut matches: HashMap<(bool, &str), usize> = HashMap::new();
    for (new, old) in &pairs {
        *matches.entry((true, new)).or_default() += 1;
        *matches.entry((false, old)).or_default() += 1;
    }
    Ok(pairs
        .iter()
        .filter(|(new, old)| matches[&(true, *new)] == 1 && matches[&(false, *old)] == 1)
        .map(|(new, old)| (new.to_string(), old.to_string()))
        .collect())
}

/// True for a file whose rules decide which files the index holds.
pub(super) fn is_ignore_file(path: &str) -> bool {
    matches!(path.rsplit('/').next(), Some(".gitignore" | ".ignore"))
}

/// The changes to apply and the files they name, when the batch leaves the set of indexed files
/// as it is: every change is a modified file that is still there, or names nothing the index
/// holds or takes (an ignored file, an empty folder), and is left out. `None` when the set of
/// files may differ.
pub(super) fn contents_only<'a>(
    conn: &Connection,
    root: &Path,
    changes: &'a [VaultChange],
) -> rusqlite::Result<Option<(Vec<&'a VaultChange>, Vec<VaultFile>)>> {
    // A removed file that was not indexed may still be a link target (an unreadable note).
    let mut held = conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM files WHERE path = ?1)
             OR EXISTS (SELECT 1 FROM links WHERE resolved = ?1)",
    )?;
    let mut apply = Vec::new();
    let mut files = Vec::new();
    for change in changes {
        if change.from.is_some() || is_ignore_file(&change.path) {
            return Ok(None);
        }
        let file = vault_file(root, &change.path);
        match (change.kind, file) {
            (ChangeKind::Modify, Some(file)) => {
                apply.push(change);
                files.push(file);
            }
            (ChangeKind::Create, None) | (ChangeKind::Remove, _)
                if !held.query_row([&change.path], |r| r.get::<_, bool>(0))? => {}
            _ => return Ok(None),
        }
    }
    Ok(Some((apply, files)))
}

/// The paths of every indexed file.
pub(super) fn indexed_paths(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT path FROM files")?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    rows.collect()
}
