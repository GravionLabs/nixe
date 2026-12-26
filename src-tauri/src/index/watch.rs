//! Vault-wide change handling: maps raw file system events to `VaultChange`s and applies them
//! to the index without a full re-extraction.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::scan::{delete_note, insert_note, reresolve_all, scan, ScanSummary};
use crate::vault::meta;
use crate::vault::resolve::{is_markdown_path, Resolver};
use crate::vault::{nanos, vault_file, walk_vault, VaultFile, SKIPPED_DIRS};
use crate::watcher::Batch;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Create,
    Modify,
    Remove,
    /// `from` of the change holds the old path.
    Rename,
}

/// One change below the vault root; paths are relative with forward slashes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VaultChange {
    pub path: String,
    pub kind: ChangeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

impl VaultChange {
    fn new(path: &str, kind: ChangeKind) -> Self {
        Self {
            path: path.into(),
            kind,
            from: None,
        }
    }
}

/// Suffix of the temp file the app writes before it renames it over a note.
const OWN_TEMP_SUFFIX: &str = ".nixe-tmp";

fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path
        .strip_prefix(root)
        .ok()?
        .to_string_lossy()
        .replace('\\', "/");
    if rel.is_empty() || rel.split('/').any(|c| SKIPPED_DIRS.contains(&c)) {
        return None;
    }
    // The temp file of the app's own atomic write (`write.rs`) never loops back as a change.
    if rel.ends_with(OWN_TEMP_SUFFIX) {
        return None;
    }
    Some(rel)
}

/// Size and modification time of the file at `path`, as `stamps` holds them; `None` for no file.
fn stamp_of(path: &Path) -> Option<(i64, i64)> {
    std::fs::metadata(path)
        .ok()
        .filter(|m| m.is_file())
        .map(|m| (m.len() as i64, nanos(m.modified()).unwrap_or(0)))
}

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
fn moved_files(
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

fn files_below(dir: &Path, root: &Path, out: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = entry.path();
        if p.is_dir() {
            files_below(&p, root, out);
        } else if let Some(rel) = relative(root, &p) {
            out.push(rel);
        }
    }
}

/// Turns the paths of one debounced batch into changes; `conn` is the index as it was before the
/// batch. The disk decides the kind: a path that is gone is removed, a new one is created, a
/// known one is modified. A removed and a created file that are the same file (`moved_files`)
/// are reported as one rename.
pub fn map_events(
    conn: &Connection,
    root: &Path,
    raw: &[PathBuf],
) -> rusqlite::Result<Vec<VaultChange>> {
    let mut known = conn.prepare_cached("SELECT size, mtime_ns FROM files WHERE path = ?1")?;
    // The paths below the folder `a/` are those from `a/` up to `a0`, the next character.
    let mut below = conn.prepare_cached("SELECT path FROM files WHERE path >= ?1 AND path < ?2")?;
    let mut paths: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    let mut push = |p: String, paths: &mut Vec<String>| {
        if seen.insert(p.clone()) {
            paths.push(p);
        }
    };
    for raw_path in raw {
        let Some(rel) = relative(root, raw_path) else {
            continue;
        };
        if raw_path.is_dir() {
            let mut inner = Vec::new();
            files_below(raw_path, root, &mut inner);
            if inner.is_empty() {
                push(rel, &mut paths);
            }
            for p in inner {
                push(p, &mut paths);
            }
        } else if !raw_path.exists() {
            // A removed folder takes every indexed file below it along.
            let bounds = [format!("{rel}/"), format!("{rel}0")];
            for k in below.query_map(bounds, |r| r.get(0))? {
                push(k?, &mut paths);
            }
            push(rel, &mut paths);
        } else {
            push(rel, &mut paths);
        }
    }
    paths.sort();

    let mut removed: Vec<(String, (i64, i64))> = Vec::new();
    let mut created: Vec<(String, (i64, i64))> = Vec::new();
    let mut changes = Vec::new();
    let mut folders: Vec<(String, ChangeKind)> = Vec::new();
    for p in &paths {
        let indexed: Option<(i64, i64)> = known
            .query_row([p], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        match (stamp_of(&root.join(p)), indexed) {
            (Some(stamp), None) => created.push((p.clone(), stamp)),
            (Some(_), Some(_)) => changes.push(VaultChange::new(p, ChangeKind::Modify)),
            (None, Some(stamp)) => removed.push((p.clone(), stamp)),
            // A folder without files (new, or gone) changes the tree, not the index.
            (None, None) if root.join(p).is_dir() => folders.push((p.clone(), ChangeKind::Create)),
            (None, None) if !root.join(p).exists() => folders.push((p.clone(), ChangeKind::Remove)),
            (None, None) => {}
        }
    }
    let mut moved = moved_files(conn, root, &removed, &created)?;
    for (path, _) in &created {
        changes.push(match moved.remove(path) {
            Some(old) => VaultChange {
                path: path.clone(),
                kind: ChangeKind::Rename,
                from: Some(old),
            },
            None => VaultChange::new(path, ChangeKind::Create),
        });
    }
    let renamed: HashSet<String> = changes.iter().filter_map(|c| c.from.clone()).collect();
    for (path, _) in &removed {
        if !renamed.contains(path) {
            changes.push(VaultChange::new(path, ChangeKind::Remove));
        }
    }
    for (path, kind) in &folders {
        // A folder with removed files below is already reported through them.
        let prefix = format!("{path}/");
        if !changes.iter().any(|c| c.path.starts_with(&prefix)) {
            changes.push(VaultChange::new(path, *kind));
        }
    }
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(changes)
}

/// True for a file whose rules decide which files the index holds.
fn is_ignore_file(path: &str) -> bool {
    matches!(path.rsplit('/').next(), Some(".gitignore" | ".ignore"))
}

/// The changes to apply and the files they name, when the batch leaves the set of indexed files
/// as it is: every change is a modified file that is still there, or names nothing the index
/// holds or takes (an ignored file, an empty folder), and is left out. `None` when the set of
/// files may differ.
fn contents_only<'a>(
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
fn indexed_paths(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT path FROM files")?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    rows.collect()
}

/// Applies `changes` to the index: changed notes are re-extracted, removed ones dropped and a
/// renamed one moves to its new path. Links are re-resolved when the set of files changed.
///
/// A batch that only modifies files reads just those: the link targets come from the index. Any
/// other batch walks the vault, and one that changes a `.gitignore` or `.ignore` file is followed
/// by a scan, which adds and drops what the rules now say.
pub fn apply_changes(
    conn: &mut Connection,
    root: &Path,
    changes: &[VaultChange],
) -> rusqlite::Result<ScanSummary> {
    if changes.is_empty() {
        return Ok(ScanSummary::default());
    }
    let (changes, files, mut paths) = match contents_only(conn, root, changes)? {
        Some((apply, _)) if apply.is_empty() => return Ok(ScanSummary::default()),
        Some((apply, files)) => (apply, files, indexed_paths(conn)?),
        None => {
            let files = walk_vault(root);
            let paths = files.iter().map(|f| f.path.clone()).collect();
            (changes.iter().collect(), files, paths)
        }
    };
    let present: HashMap<&str, &VaultFile> = files.iter().map(|f| (f.path.as_str(), f)).collect();
    // A highlight file is no link target.
    paths.retain(|p| !super::is_highlight(p));
    let resolver = Resolver::new(&paths);
    let rules_changed = changes.iter().any(|c| is_ignore_file(&c.path));

    let tx = conn.transaction()?;
    let mut summary = ScanSummary::default();
    let mut membership_changed = false;
    let mut upsert = |tx: &rusqlite::Transaction, path: &str| -> rusqlite::Result<bool> {
        let Some(&file) = present.get(path) else {
            return Ok(false);
        };
        if is_markdown_path(path) {
            // An unreadable file is left for the next scan.
            let Ok(bytes) = std::fs::read(root.join(path)) else {
                return Ok(false);
            };
            let text = String::from_utf8_lossy(&bytes);
            delete_note(tx, path)?;
            insert_note(tx, path, &text, &meta::extract(&text), &resolver)?;
            summary.extracted += 1;
        }
        tx.execute(
            "INSERT OR REPLACE INTO files (path, size, mtime_ns, ctime_ns)
             VALUES (?1, ?2, ?3, ?4)",
            params![path, file.size as i64, file.mtime_ns, file.ctime_ns],
        )?;
        Ok(true)
    };
    for change in changes {
        if let Some(from) = &change.from {
            delete_note(&tx, from)?;
            tx.execute("DELETE FROM files WHERE path = ?1", [from])?;
            membership_changed = true;
        }
        match change.kind {
            ChangeKind::Remove => {
                delete_note(&tx, &change.path)?;
                let n = tx.execute("DELETE FROM files WHERE path = ?1", [&change.path])?;
                summary.removed += n;
                membership_changed = true;
            }
            ChangeKind::Create | ChangeKind::Rename => {
                membership_changed = true;
                if !upsert(&tx, &change.path)? {
                    delete_note(&tx, &change.path)?;
                    tx.execute("DELETE FROM files WHERE path = ?1", [&change.path])?;
                }
            }
            ChangeKind::Modify => {
                if !upsert(&tx, &change.path)? {
                    // Gone or ignored by now.
                    delete_note(&tx, &change.path)?;
                    summary.removed +=
                        tx.execute("DELETE FROM files WHERE path = ?1", [&change.path])?;
                    membership_changed = true;
                }
            }
        }
    }
    if membership_changed {
        reresolve_all(&tx, &resolver)?;
    }
    tx.commit()?;
    if rules_changed {
        let scanned = scan(conn, root, |_| {})?;
        summary.extracted += scanned.extracted;
        summary.removed += scanned.removed;
    }
    Ok(summary)
}

/// Maps one batch of the watcher to changes and applies them to the index at `db`; `changed` gets
/// what was applied. `rescan` is called instead when events were lost or the batch could not be
/// applied, so that the index does not stay behind the disk.
pub fn follow_batch(
    db: &Path,
    root: &Path,
    batch: &Batch,
    changed: impl FnOnce(&[VaultChange]),
    rescan: impl FnOnce(),
) {
    if batch.rescan {
        return rescan();
    }
    let applied = super::open(db).and_then(|mut conn| {
        let changes = map_events(&conn, root, &batch.paths)?;
        apply_changes(&mut conn, root, &changes)?;
        Ok(changes)
    });
    match applied {
        Ok(changes) if changes.is_empty() => {}
        Ok(changes) => changed(&changes),
        Err(e) => {
            log::warn!("changes of the vault not applied, scanning it again: {e}");
            rescan();
        }
    }
}

/// What a scan after lost events found.
#[derive(Debug, PartialEq, Eq)]
pub struct Rescanned {
    /// The files that differ from what the index held; a rename shows as remove and create.
    pub changes: Vec<VaultChange>,
    /// The number of notes of the index after the scan.
    pub notes: usize,
}

/// The indexed paths with what tells that a file changed.
fn stamps(conn: &Connection) -> rusqlite::Result<HashMap<String, (i64, i64)>> {
    let mut stmt = conn.prepare("SELECT path, size, mtime_ns FROM files")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
    rows.collect()
}

/// Brings the index at `db` in line with the vault at `root` and says what differed.
pub fn rescan(db: &Path, root: &Path) -> rusqlite::Result<Rescanned> {
    let mut conn = super::open(db)?;
    let before = stamps(&conn)?;
    scan(&mut conn, root, |_| {})?;
    let after = stamps(&conn)?;
    let mut changes: Vec<VaultChange> = after
        .iter()
        .filter_map(|(path, stamp)| match before.get(path) {
            None => Some(VaultChange::new(path, ChangeKind::Create)),
            Some(old) if old != stamp => Some(VaultChange::new(path, ChangeKind::Modify)),
            Some(_) => None,
        })
        .chain(
            before
                .keys()
                .filter(|path| !after.contains_key(*path))
                .map(|path| VaultChange::new(path, ChangeKind::Remove)),
        )
        .collect();
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Rescanned {
        changes,
        notes: super::read::note_count(&conn)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::cell::{Cell, RefCell};
    use std::fs;

    /// A vault with `a.md` and its scanned index; returns the folder, the vault and the index.
    fn vault() -> (TestDir, PathBuf, PathBuf) {
        let dir = TestDir::new("nixe-follow-");
        let root = dir.join("vault");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "a").unwrap();
        let db = dir.join("index.sqlite");
        rescan(&db, &root).unwrap();
        (dir, root, db)
    }

    fn batch(root: &Path, names: &[&str], rescan: bool) -> Batch {
        Batch {
            paths: names.iter().map(|n| root.join(n)).collect(),
            rescan,
        }
    }

    /// Follows `batch` and returns the applied changes and how often a rescan was asked for.
    fn follow(db: &Path, root: &Path, batch: &Batch) -> (Vec<VaultChange>, usize) {
        let applied = RefCell::new(Vec::new());
        let rescans = Cell::new(0);
        follow_batch(
            db,
            root,
            batch,
            |changes| applied.borrow_mut().extend_from_slice(changes),
            || rescans.set(rescans.get() + 1),
        );
        (applied.into_inner(), rescans.get())
    }

    #[test]
    fn an_applied_batch_needs_no_rescan() {
        let (_dir, root, db) = vault();
        fs::write(root.join("b.md"), "b").unwrap();
        let (applied, rescans) = follow(&db, &root, &batch(&root, &["b.md"], false));
        assert_eq!(applied, [VaultChange::new("b.md", ChangeKind::Create)]);
        assert_eq!(rescans, 0);
    }

    #[test]
    fn a_batch_with_lost_events_is_followed_by_a_scan_only() {
        let (_dir, root, db) = vault();
        fs::write(root.join("b.md"), "b").unwrap();
        assert_eq!(
            follow(&db, &root, &batch(&root, &["b.md"], true)),
            (Vec::new(), 1)
        );
    }

    #[test]
    fn a_batch_that_cannot_be_applied_is_followed_by_a_scan_that_catches_up() {
        let (_dir, root, db) = vault();
        let conn = crate::index::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TRIGGER fail BEFORE INSERT ON notes BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .unwrap();
        fs::write(root.join("b.md"), "b").unwrap();
        assert_eq!(
            follow(&db, &root, &batch(&root, &["b.md"], false)),
            (Vec::new(), 1)
        );
        // The failure was a passing one.
        conn.execute_batch("DROP TRIGGER fail").unwrap();
        let scanned = rescan(&db, &root).unwrap();
        assert_eq!(
            scanned.changes,
            [VaultChange::new("b.md", ChangeKind::Create)]
        );
        assert_eq!(scanned.notes, 2);
    }

    #[test]
    fn an_index_that_cannot_be_opened_asks_for_a_scan() {
        let (dir, root, _db) = vault();
        // A folder is no database.
        let (applied, rescans) = follow(&dir, &root, &batch(&root, &["a.md"], false));
        assert!(applied.is_empty());
        assert_eq!(rescans, 1);
    }

    #[test]
    fn a_rescan_says_what_was_created_modified_and_removed() {
        let (_dir, root, db) = vault();
        fs::write(root.join("gone.md"), "g").unwrap();
        rescan(&db, &root).unwrap();
        fs::remove_file(root.join("gone.md")).unwrap();
        fs::write(root.join("a.md"), "longer").unwrap();
        fs::write(root.join("new.md"), "n").unwrap();
        assert_eq!(
            rescan(&db, &root).unwrap().changes,
            [
                VaultChange::new("a.md", ChangeKind::Modify),
                VaultChange::new("gone.md", ChangeKind::Remove),
                VaultChange::new("new.md", ChangeKind::Create),
            ]
        );
        assert_eq!(rescan(&db, &root).unwrap().changes, []);
    }
}
