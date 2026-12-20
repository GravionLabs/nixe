//! Incremental scan: walks the vault and re-extracts only the notes whose mtime or size changed.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{params, Connection, Transaction};
use serde::Serialize;

use crate::vault::meta::{self, NoteMeta};
use crate::vault::resolve::{is_markdown_path, Resolver};
use crate::vault::{walk_vault, VaultFile};

/// Progress of a running scan; `total` is the number of notes to extract.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct ScanProgress {
    pub done: usize,
    pub total: usize,
}

/// What a finished scan changed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ScanSummary {
    pub extracted: usize,
    pub removed: usize,
}

/// Brings the index in line with the vault at `root`. `on_progress` is called before the first
/// extraction and after each one.
pub fn scan(
    conn: &mut Connection,
    root: &Path,
    mut on_progress: impl FnMut(ScanProgress),
) -> rusqlite::Result<ScanSummary> {
    let files = walk_vault(root);

    let known: HashMap<String, (u64, i64)> = {
        let mut stmt = conn.prepare("SELECT path, size, mtime_ns FROM files")?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get(0)?, (r.get::<_, i64>(1)? as u64, r.get(2)?)))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    let present: HashSet<&str> = files.iter().map(|f| f.path.as_str()).collect();

    let removed: Vec<&String> = known
        .keys()
        .filter(|p| !present.contains(p.as_str()))
        .collect();
    let changed: Vec<&VaultFile> = files
        .iter()
        .filter(|f| known.get(&f.path) != Some(&(f.size, f.mtime_ns)))
        .collect();
    let added = changed.iter().any(|f| !known.contains_key(&f.path));
    let to_extract: Vec<&VaultFile> = changed
        .iter()
        .copied()
        .filter(|f| is_markdown_path(&f.path))
        .collect();

    if changed.is_empty() && removed.is_empty() {
        return Ok(ScanSummary::default());
    }

    // A highlight file is no link target.
    let paths: Vec<&str> = files
        .iter()
        .map(|f| f.path.as_str())
        .filter(|p| !super::is_highlight(p))
        .collect();
    let resolver = Resolver::new(&paths);
    let total = to_extract.len();
    let mut progress = ScanProgress { done: 0, total };
    on_progress(progress);

    let tx = conn.transaction()?;
    for path in &removed {
        delete_note(&tx, path)?;
        tx.execute("DELETE FROM files WHERE path = ?1", [path])?;
    }
    let mut extracted_paths = HashSet::new();
    for file in &to_extract {
        // An unreadable file is skipped and retried on the next scan.
        if let Ok(bytes) = std::fs::read(root.join(&file.path)) {
            let text = String::from_utf8_lossy(&bytes);
            delete_note(&tx, &file.path)?;
            insert_note(&tx, &file.path, &text, &meta::extract(&text), &resolver)?;
            extracted_paths.insert(file.path.as_str());
        }
        progress.done += 1;
        on_progress(progress);
    }
    for file in &changed {
        if !is_markdown_path(&file.path) || extracted_paths.contains(file.path.as_str()) {
            tx.execute(
                "INSERT OR REPLACE INTO files (path, size, mtime_ns, ctime_ns)
                 VALUES (?1, ?2, ?3, ?4)",
                params![file.path, file.size as i64, file.mtime_ns, file.ctime_ns],
            )?;
        }
    }
    if added || !removed.is_empty() {
        reresolve_all(&tx, &resolver)?;
    }
    tx.commit()?;
    Ok(ScanSummary {
        extracted: extracted_paths.len(),
        removed: removed.len(),
    })
}

pub(super) fn delete_note(tx: &Transaction, path: &str) -> rusqlite::Result<()> {
    let id: Option<i64> = tx
        .query_row("SELECT id FROM notes WHERE path = ?1", [path], |r| r.get(0))
        .ok();
    if let Some(id) = id {
        tx.execute("DELETE FROM notes_fts WHERE rowid = ?1", [id])?;
        tx.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    }
    Ok(())
}

pub(super) fn insert_note(
    tx: &Transaction,
    path: &str,
    body: &str,
    meta: &NoteMeta,
    resolver: &Resolver,
) -> rusqlite::Result<()> {
    let title = path
        .rsplit('/')
        .next()
        .map(|n| n.rsplit_once('.').map_or(n, |(stem, _)| stem))
        .unwrap_or(path);
    tx.execute(
        "INSERT INTO notes (path, title, aliases, warnings) VALUES (?1, ?2, ?3, ?4)",
        params![
            path,
            title,
            serde_json::to_string(&meta.aliases).unwrap_or_default(),
            serde_json::to_string(&meta.warnings).unwrap_or_default()
        ],
    )?;
    let id = tx.last_insert_rowid();
    // The hit of a highlight file shows its source, not the id the file is named by.
    let (fts_title, fts_aliases) = if super::is_highlight(path) {
        ("", String::new())
    } else {
        (title, meta.aliases.join("\n"))
    };
    tx.execute(
        "INSERT INTO notes_fts (rowid, title, aliases, body) VALUES (?1, ?2, ?3, ?4)",
        params![id, fts_title, fts_aliases, body],
    )?;
    // A highlight file is searchable, nothing more: no links, tags, properties, headings, blocks or tasks.
    if super::is_highlight(path) {
        return Ok(());
    }

    let mut link = tx.prepare_cached(
        "INSERT INTO links (source_id, target, heading, block, alias, kind, resolved, line, context)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    let lines: Vec<&str> = body.lines().collect();
    let context = |line: usize| -> String {
        let text = lines.get(line.wrapping_sub(1)).copied().unwrap_or("");
        text.trim()
            .trim_start_matches('\u{feff}')
            .trim()
            .chars()
            .take(200)
            .collect()
    };
    for l in &meta.links {
        // `[[#Heading]]` points at the note itself.
        let resolved = if l.target.is_empty() {
            Some(path.to_string())
        } else {
            resolver.resolve_from(path, &l.target)
        };
        let kind = if l.embed { "embed" } else { "link" };
        link.execute(params![
            id,
            l.target,
            l.heading,
            l.block,
            l.alias,
            kind,
            resolved,
            l.line as i64,
            context(l.line)
        ])?;
    }
    for l in meta.markdown_links.iter().chain(&meta.file_links) {
        let resolved = resolver.resolve_markdown_from(path, &l.target);
        link.execute(params![
            id,
            l.target,
            l.heading,
            None::<String>,
            None::<String>,
            "markdown",
            resolved,
            l.line as i64,
            context(l.line)
        ])?;
    }
    let mut tag =
        tx.prepare_cached("INSERT INTO tags (note_id, tag, folded) VALUES (?1, ?2, ?3)")?;
    for t in &meta.tags {
        tag.execute(params![id, t, super::tags::fold_case(t)])?;
    }
    let mut heading = tx.prepare_cached(
        "INSERT INTO headings (note_id, position, level, text) VALUES (?1, ?2, ?3, ?4)",
    )?;
    for (i, h) in meta.headings.iter().enumerate() {
        heading.execute(params![id, i as i64, h.level, h.text])?;
    }
    let mut block = tx.prepare_cached("INSERT INTO blocks (note_id, block) VALUES (?1, ?2)")?;
    for b in &meta.blocks {
        block.execute(params![id, b])?;
    }
    let mut task = tx.prepare_cached(
        "INSERT INTO tasks (note_id, line, done, text, source, heading, tags)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for t in &meta.tasks {
        task.execute(params![
            id,
            t.line as i64,
            t.done,
            t.text,
            t.source,
            t.heading,
            serde_json::to_string(&t.tags).unwrap_or_default()
        ])?;
    }
    let mut prop = tx.prepare_cached(
        "INSERT INTO properties (note_id, key, type, value) VALUES (?1, ?2, ?3, ?4)",
    )?;
    for p in &meta.properties {
        let kind = serde_json::to_value(p.kind)
            .ok()
            .and_then(|v| v.as_str().map(str::to_string))
            .unwrap_or_default();
        prop.execute(params![id, p.key, kind, p.value.to_string()])?;
    }
    Ok(())
}

/// Files appeared or vanished, so any link may now resolve differently.
pub(super) fn reresolve_all(tx: &Transaction, resolver: &Resolver) -> rusqlite::Result<()> {
    let rows: Vec<(i64, String, Option<String>, String, String)> = {
        let mut stmt = tx.prepare(
            "SELECT l.id, l.target, l.resolved, n.path, l.kind FROM links l JOIN notes n ON n.id = l.source_id",
        )?;
        let mapped = stmt.query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?;
        mapped.collect::<Result<_, _>>()?
    };
    let mut update = tx.prepare_cached("UPDATE links SET resolved = ?1 WHERE id = ?2")?;
    for (id, target, current, source, kind) in rows {
        let now = if target.is_empty() {
            Some(source)
        } else if kind == "markdown" {
            resolver.resolve_markdown_from(&source, &target)
        } else {
            resolver.resolve_from(&source, &target)
        };
        if now != current {
            update.execute(params![now, id])?;
        }
    }
    Ok(())
}
