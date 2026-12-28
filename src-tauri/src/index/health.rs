//! The vault health report: broken links, missing headings and blocks, orphan notes, duplicate basenames and unused
//! attachments, all computed from the index with a few queries (no file is read).

use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::Connection;
use serde::Serialize;

use super::NOT_HIGHLIGHT;
use crate::links::dead::LinkNote;
use crate::moment::DatedNotes;
use crate::vault::resolve::is_markdown_path;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BrokenLink {
    /// The note containing the link.
    pub source: String,
    /// 1-based line of the link in the source note.
    pub line: usize,
    /// The link target as written (`Missing` in `[[Missing#Heading]]`).
    pub target: String,
    /// `link`, `embed` or `markdown`.
    pub kind: String,
    /// The trimmed text of the line holding the link.
    pub context: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NoteRef {
    pub path: String,
    pub title: String,
}

/// Notes sharing one basename (case-insensitive), so `[[name]]` cannot pick one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DuplicateGroup {
    pub name: String,
    pub paths: Vec<String>,
}

/// An attachment above the size limit of the report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LargeAttachment {
    pub path: String,
    /// Size in bytes.
    pub size: u64,
}

/// Attachments above this size (5 MB) are listed in the report (#760).
pub const LARGE_ATTACHMENT_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthReport {
    /// Links that resolve to no file: the target is missing or ambiguous.
    pub broken_links: Vec<BrokenLink>,
    /// Wikilinks and embeds whose note exists but lacks the heading or block id; `target` is
    /// `Note#Heading` or `Note#^id` (`#Heading` for a link to the same note).
    pub missing_anchors: Vec<BrokenLink>,
    /// Notes without any link to or from another note. Daily, weekly and monthly notes never count.
    pub orphans: Vec<NoteRef>,
    pub duplicates: Vec<DuplicateGroup>,
    /// Vault-relative paths of non-Markdown files no note links or embeds; `.base` files are left out.
    pub unused_attachments: Vec<String>,
    /// Non-Markdown files above `LARGE_ATTACHMENT_BYTES`, used or not, biggest first (#760).
    pub large_attachments: Vec<LargeAttachment>,
}

/// True when `path` is `folder` or lies below it (`folder` is vault-relative; slashes at
/// either end are ignored).
pub(super) fn in_folder(path: &str, folder: &str) -> bool {
    let folder = folder.trim_matches('/');
    let folder = folder.strip_prefix("./").unwrap_or(folder);
    !folder.is_empty()
        && path
            .strip_prefix(folder)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// A `.base` file is opened itself, like a note: nothing has to link to it.
fn is_base(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("base"))
}

fn is_hidden(path: &str) -> bool {
    path.split('/').any(|part| part.starts_with('.'))
}

/// The report for the indexed vault. Paths in a folder of `exclude` (vault-relative, for
/// example templates or an archive) are left out of every list. `dated` is the daily, weekly and
/// monthly notes of the vault, which are no orphans.
pub fn report(
    conn: &Connection,
    exclude: &[String],
    dated: &DatedNotes,
) -> rusqlite::Result<HealthReport> {
    report_with(conn, exclude, LARGE_ATTACHMENT_BYTES, dated)
}

/// `report` of the whole vault with the default dated notes.
#[cfg(test)]
pub(super) fn plain_report(conn: &Connection) -> rusqlite::Result<HealthReport> {
    report(conn, &[], &DatedNotes::default())
}

/// `report` with the size above which an attachment counts as large.
pub fn report_with(
    conn: &Connection,
    exclude: &[String],
    large_bytes: u64,
    dated: &DatedNotes,
) -> rusqlite::Result<HealthReport> {
    let excluded = |path: &str| exclude.iter().any(|f| in_folder(path, f));
    let mut out = HealthReport::default();

    let mut stmt = conn.prepare(
        "SELECT n.path, l.line, l.target, l.kind, l.context
         FROM links l JOIN notes n ON n.id = l.source_id
         WHERE l.resolved IS NULL AND n.path NOT LIKE '.nixe/highlights/%'
         ORDER BY n.path, l.line, l.id",
    )?;
    for row in stmt.query_map([], |r| {
        Ok(BrokenLink {
            source: r.get(0)?,
            line: r.get::<_, i64>(1)? as usize,
            target: r.get(2)?,
            kind: r.get(3)?,
            context: r.get(4)?,
        })
    })? {
        let link = row?;
        if !excluded(&link.source) {
            out.broken_links.push(link);
        }
    }

    out.missing_anchors = missing_anchors(conn)?;
    out.missing_anchors.retain(|l| !excluded(&l.source));

    // No link out (self links do not count) and none in from another note.
    let mut stmt = conn.prepare(
        &format!("SELECT n.path, n.title FROM notes n
         WHERE {NOT_HIGHLIGHT} AND NOT EXISTS (SELECT 1 FROM links l WHERE l.source_id = n.id AND l.resolved IS NOT n.path)
           AND NOT EXISTS (SELECT 1 FROM links l WHERE l.resolved = n.path AND l.source_id <> n.id)
         ORDER BY n.path"),
    )?;
    for row in stmt.query_map([], |r| {
        Ok(NoteRef {
            path: r.get(0)?,
            title: r.get(1)?,
        })
    })? {
        let note = row?;
        if !excluded(&note.path) && !dated.matches(&note.path) {
            out.orphans.push(note);
        }
    }

    let mut by_name: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut stmt = conn.prepare(&format!(
        "SELECT n.path, n.title FROM notes n WHERE {NOT_HIGHLIGHT} ORDER BY n.path"
    ))?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (path, title) = row?;
        if !excluded(&path) {
            by_name.entry(title.to_lowercase()).or_default().push(path);
        }
    }
    out.duplicates = by_name
        .into_values()
        .filter(|paths| paths.len() > 1)
        .map(|paths| DuplicateGroup {
            name: paths[0]
                .rsplit('/')
                .next()
                .and_then(|n| n.rsplit_once('.').map(|(stem, _)| stem))
                .unwrap_or(&paths[0])
                .to_string(),
            paths,
        })
        .collect();

    let mut stmt = conn.prepare(
        "SELECT f.path FROM files f
         WHERE NOT EXISTS (SELECT 1 FROM links l WHERE l.resolved = f.path) ORDER BY f.path",
    )?;
    for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
        let path = row?;
        if !is_markdown_path(&path) && !is_base(&path) && !is_hidden(&path) && !excluded(&path) {
            out.unused_attachments.push(path);
        }
    }

    let mut stmt = conn.prepare("SELECT path, size FROM files WHERE size > ?1")?;
    for row in stmt.query_map([large_bytes as i64], |r| {
        Ok(LargeAttachment {
            path: r.get(0)?,
            size: r.get::<_, i64>(1)? as u64,
        })
    })? {
        let a = row?;
        if !is_markdown_path(&a.path) && !is_hidden(&a.path) && !excluded(&a.path) {
            out.large_attachments.push(a);
        }
    }
    out.large_attachments
        .sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.path.cmp(&b.path)));
    Ok(out)
}

/// How a heading of a link and of a note are compared: the rule of `headingKey` in
/// `src/app/core/markdown/embed.ts`, without case and the characters a link cannot hold.
fn heading_key(text: &str) -> String {
    text.to_lowercase()
        .replace([':', '#', '|', '^', '?', '%', '[', ']', '\\'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Whether a note with the heading keys `headings` has `wanted`. A path like `Outer#Inner`
/// counts when each of its parts is a heading.
fn has_heading(headings: &HashSet<String>, wanted: &str) -> bool {
    headings.contains(&heading_key(wanted))
        || (wanted.contains('#')
            && wanted
                .split('#')
                .filter(|part| !part.trim().is_empty())
                .all(|part| headings.contains(&heading_key(part))))
}

/// The wikilinks and embeds to a note that lacks their heading or block id, by source and line.
/// Links to other files (`doc.pdf#page=2`) and passage links (`#highlight=<id>`) are no headings.
fn missing_anchors(conn: &Connection) -> rusqlite::Result<Vec<BrokenLink>> {
    let mut links = conn.prepare(
        "SELECT n.path, l.line, l.target, l.kind, l.context, l.heading, l.block, t.id
         FROM links l JOIN notes n ON n.id = l.source_id JOIN notes t ON t.path = l.resolved
         WHERE l.kind <> 'markdown' AND (l.heading IS NOT NULL OR l.block IS NOT NULL)
           AND n.path NOT LIKE '.nixe/highlights/%'
         ORDER BY n.path, l.line, l.id",
    )?;
    let mut headings_of = conn.prepare("SELECT text FROM headings WHERE note_id = ?1")?;
    let mut has_block =
        conn.prepare("SELECT EXISTS (SELECT 1 FROM blocks WHERE note_id = ?1 AND block = ?2)")?;
    let mut headings: HashMap<i64, HashSet<String>> = HashMap::new();
    let mut out = Vec::new();
    let mut rows = links.query([])?;
    while let Some(r) = rows.next()? {
        let heading: Option<String> = r.get(5)?;
        let block: Option<String> = r.get(6)?;
        let id: i64 = r.get(7)?;
        let anchor = if let Some(block) = block {
            if has_block.query_row((id, &block), |r| r.get(0))? {
                continue;
            }
            format!("^{block}")
        } else {
            let wanted = heading.unwrap_or_default();
            if wanted.starts_with("highlight=") {
                continue;
            }
            let known = match headings.entry(id) {
                Entry::Occupied(e) => e.into_mut(),
                Entry::Vacant(e) => e.insert(
                    headings_of
                        .query_map([id], |r| r.get::<_, String>(0))?
                        .map(|h| h.map(|h| heading_key(&h)))
                        .collect::<Result<_, _>>()?,
                ),
            };
            if has_heading(known, &wanted) {
                continue;
            }
            wanted
        };
        let note: String = r.get(2)?;
        out.push(BrokenLink {
            source: r.get(0)?,
            line: r.get::<_, i64>(1)? as usize,
            target: format!("{note}#{anchor}"),
            kind: r.get(3)?,
            context: r.get(4)?,
        });
    }
    Ok(out)
}

/// The `type: link` notes with their `url` property (see `docs/links.md`), outside the
/// `exclude` folders, sorted by path. A note without a URL is left out.
pub fn link_notes(conn: &Connection, exclude: &[String]) -> rusqlite::Result<Vec<LinkNote>> {
    let mut stmt = conn.prepare(
        "SELECT n.path, t.value, u.value FROM notes n
         JOIN properties t ON t.note_id = n.id AND lower(t.key) = 'type'
         JOIN properties u ON u.note_id = n.id AND lower(u.key) = 'url'
         ORDER BY n.path, u.rowid",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    let mut out: Vec<LinkNote> = Vec::new();
    for row in rows {
        let (path, kind, raw) = row?;
        let text = |raw: &str| serde_json::from_str::<String>(raw).unwrap_or_default();
        let url = text(&raw).trim().to_string();
        if text(&kind) != "link"
            || url.is_empty()
            || excluded_path(&path, exclude)
            || out.last().is_some_and(|l| l.path == path)
        {
            continue;
        }
        out.push(LinkNote { path, url });
    }
    Ok(out)
}

fn excluded_path(path: &str, exclude: &[String]) -> bool {
    exclude.iter().any(|f| in_folder(path, f))
}

#[cfg(test)]
mod tests;
