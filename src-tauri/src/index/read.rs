//! Read side of the index: what the commands return.

use std::collections::{BTreeSet, HashMap};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;

use super::{tags::fold_case, NOT_HIGHLIGHT};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NoteSummary {
    pub path: String,
    pub title: String,
    pub aliases: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IndexedLink {
    pub target: String,
    pub heading: Option<String>,
    pub block: Option<String>,
    pub alias: Option<String>,
    /// `link`, `embed` or `markdown`.
    pub kind: String,
    /// Vault-relative path of the target, `None` when missing or ambiguous.
    pub resolved: Option<String>,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IndexedHeading {
    pub level: u8,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct IndexedProperty {
    pub key: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub value: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NoteRecord {
    pub path: String,
    pub title: String,
    pub aliases: Vec<String>,
    pub warnings: Vec<String>,
    pub links: Vec<IndexedLink>,
    pub tags: Vec<String>,
    pub headings: Vec<IndexedHeading>,
    pub properties: Vec<IndexedProperty>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Backlink {
    /// The note containing the link.
    pub source: String,
    pub heading: Option<String>,
    pub block: Option<String>,
    pub alias: Option<String>,
    pub kind: String,
    /// 1-based line of the link in the source note.
    pub line: usize,
    /// The trimmed text of that line.
    pub context: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TagCount {
    pub tag: String,
    pub count: usize,
}

/// `state` is `idle` (no vault), `scanning`, `ready` or `error`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IndexStatus {
    pub state: String,
    pub done: usize,
    pub total: usize,
    pub notes: usize,
    pub error: Option<String>,
    /// Why the vault is not watched: changes made outside the app are not picked up.
    pub unwatched: Option<String>,
}

impl IndexStatus {
    pub fn idle() -> Self {
        IndexStatus {
            state: "idle".into(),
            done: 0,
            total: 0,
            notes: 0,
            error: None,
            unwatched: None,
        }
    }
}

pub fn notes(conn: &Connection) -> rusqlite::Result<Vec<NoteSummary>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT n.path, n.title, n.aliases FROM notes n WHERE {NOT_HIGHLIGHT} ORDER BY n.path"
    ))?;
    let rows = stmt.query_map([], |r| {
        let aliases: String = r.get(2)?;
        Ok(NoteSummary {
            path: r.get(0)?,
            title: r.get(1)?,
            aliases: serde_json::from_str(&aliases).unwrap_or_default(),
        })
    })?;
    rows.collect()
}

pub fn note_count(conn: &Connection) -> rusqlite::Result<usize> {
    conn.query_row(
        &format!("SELECT COUNT(*) FROM notes n WHERE {NOT_HIGHLIGHT}"),
        [],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n as usize)
}

pub fn note_meta(conn: &Connection, path: &str) -> rusqlite::Result<Option<NoteRecord>> {
    let row = conn
        .query_row(
            "SELECT id, title, aliases, warnings FROM notes WHERE path = ?1",
            [path],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((id, title, aliases, warnings)) = row else {
        return Ok(None);
    };
    let links = conn
        .prepare("SELECT target, heading, block, alias, kind, resolved, line FROM links WHERE source_id = ?1 ORDER BY id")?
        .query_map([id], |r| {
            Ok(IndexedLink {
                target: r.get(0)?,
                heading: r.get(1)?,
                block: r.get(2)?,
                alias: r.get(3)?,
                kind: r.get(4)?,
                resolved: r.get(5)?,
                line: r.get::<_, i64>(6)? as usize,
            })
        })?
        .collect::<Result<_, _>>()?;
    let tags = conn
        .prepare("SELECT tag FROM tags WHERE note_id = ?1 ORDER BY rowid")?
        .query_map([id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let headings = conn
        .prepare("SELECT level, text FROM headings WHERE note_id = ?1 ORDER BY position")?
        .query_map([id], |r| {
            Ok(IndexedHeading {
                level: r.get(0)?,
                text: r.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let properties = conn
        .prepare("SELECT key, type, value FROM properties WHERE note_id = ?1 ORDER BY rowid")?
        .query_map([id], |r| {
            let value: String = r.get(2)?;
            Ok(IndexedProperty {
                key: r.get(0)?,
                kind: r.get(1)?,
                value: serde_json::from_str(&value).unwrap_or(Value::Null),
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(Some(NoteRecord {
        path: path.to_string(),
        title,
        aliases: serde_json::from_str(&aliases).unwrap_or_default(),
        warnings: serde_json::from_str(&warnings).unwrap_or_default(),
        links,
        tags,
        headings,
        properties,
    }))
}

/// A link or embed of a note, as the bases query it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteLink {
    /// The target as written; empty for a link to the note itself.
    pub target: String,
    /// Vault-relative path of the target, `None` when missing or ambiguous.
    pub resolved: Option<String>,
    pub embed: bool,
}

/// A file of the vault with everything the bases filter and show. A file that is no indexed note
/// (an attachment, a `.base` file) has its file data and backlinks, and no properties, tags or links.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct NoteFile {
    pub path: String,
    /// The name without its extension.
    pub title: String,
    /// An indexed Markdown note; false for any other file.
    pub note: bool,
    pub size: u64,
    pub ctime_ns: i64,
    pub mtime_ns: i64,
    /// In the order of the frontmatter.
    pub properties: Vec<IndexedProperty>,
    pub tags: Vec<String>,
    /// In document order, wikilinks before Markdown links.
    pub links: Vec<NoteLink>,
    /// The other notes that link to or embed this one, sorted.
    pub backlinks: Vec<String>,
}

/// What a base is answered from.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct BaseNotes {
    /// Every file of the vault but the hidden ones, notes and other files, sorted by path: the
    /// rows of a base.
    pub notes: Vec<NoteFile>,
    /// The path of every file of the vault, sorted.
    pub files: Vec<String>,
}

/// A file in a folder whose name starts with a dot, or one whose own name does.
pub(super) fn is_hidden(path: &str) -> bool {
    path.split('/').any(|part| part.starts_with('.'))
}

/// The name of the file at `path`.
pub(super) fn file_name(path: &str) -> &str {
    path.rsplit_once('/').map_or(path, |(_, name)| name)
}

/// The name of the file at `path` without its extension.
fn stem(path: &str) -> &str {
    let name = file_name(path);
    name.rsplit_once('.').map_or(name, |(stem, _)| stem)
}

/// Every file of the vault but the hidden ones, with its file data; the notes also with their
/// properties, tags and links.
pub fn base_notes(conn: &Connection) -> rusqlite::Result<BaseNotes> {
    // One transaction, so every statement sees the same state of the index.
    let tx = conn.unchecked_transaction()?;
    let mut files = Vec::new();
    let mut notes: Vec<NoteFile> = Vec::new();
    // Row id of a note and path of a file to its position in `notes`.
    let mut by_id: HashMap<i64, usize> = HashMap::new();
    let mut by_path: HashMap<String, usize> = HashMap::new();
    // Row id of a hidden note to its path.
    let mut hidden_notes: HashMap<i64, String> = HashMap::new();
    let mut stmt = tx.prepare(
        "SELECT f.path, n.id, n.title, f.size, f.ctime_ns, f.mtime_ns
         FROM files f LEFT JOIN notes n ON n.path = f.path ORDER BY f.path",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let path: String = row.get(0)?;
        files.push(path.clone());
        let id: Option<i64> = row.get(1)?;
        if is_hidden(&path) {
            if let Some(id) = id {
                hidden_notes.insert(id, path);
            }
            continue;
        }
        let title: Option<String> = row.get(2)?;
        if let Some(id) = id {
            by_id.insert(id, notes.len());
        }
        by_path.insert(path.clone(), notes.len());
        notes.push(NoteFile {
            title: title.unwrap_or_else(|| stem(&path).to_string()),
            note: id.is_some(),
            path,
            size: row.get::<_, i64>(3)? as u64,
            ctime_ns: row.get(4)?,
            mtime_ns: row.get(5)?,
            ..NoteFile::default()
        });
    }

    let mut stmt = tx.prepare("SELECT note_id, key, type, value FROM properties ORDER BY rowid")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        if let Some(&i) = by_id.get(&row.get(0)?) {
            let value: String = row.get(3)?;
            notes[i].properties.push(IndexedProperty {
                key: row.get(1)?,
                kind: row.get(2)?,
                value: serde_json::from_str(&value).unwrap_or(Value::Null),
            });
        }
    }

    let mut stmt = tx.prepare("SELECT note_id, tag FROM tags ORDER BY rowid")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        if let Some(&i) = by_id.get(&row.get(0)?) {
            notes[i].tags.push(row.get(1)?);
        }
    }

    let mut stmt = tx.prepare("SELECT source_id, target, resolved, kind FROM links ORDER BY id")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        let source = by_id.get(&id).copied();
        // A hidden note is no row, but its links are backlinks of the files it links to.
        let from = match (source, hidden_notes.get(&id)) {
            (Some(i), _) => notes[i].path.clone(),
            (None, Some(path)) => path.clone(),
            (None, None) => continue,
        };
        let link = NoteLink {
            target: row.get(1)?,
            resolved: row.get(2)?,
            embed: row.get::<_, String>(3)? == "embed",
        };
        if let Some(&target) = link.resolved.as_ref().and_then(|p| by_path.get(p)) {
            if notes[target].path != from {
                notes[target].backlinks.push(from);
            }
        }
        if let Some(i) = source {
            notes[i].links.push(link);
        }
    }
    for note in &mut notes {
        note.backlinks.sort();
        note.backlinks.dedup();
    }
    Ok(BaseNotes { notes, files })
}

/// A file that is no indexed note, like a `.base` file, with what the index knows of it: its
/// data and the notes that link to or embed it. An unknown file has its path alone.
pub fn base_file(conn: &Connection, path: &str) -> rusqlite::Result<NoteFile> {
    let mut file = NoteFile {
        path: path.to_string(),
        title: stem(path).into(),
        ..NoteFile::default()
    };
    let data = conn
        .query_row(
            "SELECT size, ctime_ns, mtime_ns FROM files WHERE path = ?1",
            params![path],
            |r| Ok((r.get::<_, i64>(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some((size, ctime_ns, mtime_ns)) = data {
        (file.size, file.ctime_ns, file.mtime_ns) = (size as u64, ctime_ns, mtime_ns);
    }
    file.backlinks = conn
        .prepare(
            "SELECT DISTINCT n.path FROM links l JOIN notes n ON n.id = l.source_id
             WHERE l.resolved = ?1 AND n.path <> ?1 ORDER BY n.path",
        )?
        .query_map(params![path], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(file)
}

/// Links whose resolved target is `path`, a note linking to itself excluded.
pub fn backlinks(conn: &Connection, path: &str) -> rusqlite::Result<Vec<Backlink>> {
    let mut stmt = conn.prepare(
        "SELECT n.path, l.heading, l.block, l.alias, l.kind, l.line, l.context
         FROM links l JOIN notes n ON n.id = l.source_id
         WHERE l.resolved = ?1 AND n.path <> ?1 AND n.path NOT LIKE '.nixe/highlights/%'
         ORDER BY n.path, l.id",
    )?;
    let rows = stmt.query_map(params![path], |r| {
        Ok(Backlink {
            source: r.get(0)?,
            heading: r.get(1)?,
            block: r.get(2)?,
            alias: r.get(3)?,
            kind: r.get(4)?,
            line: r.get::<_, i64>(5)? as usize,
            context: r.get(6)?,
        })
    })?;
    rows.collect()
}

/// A note close to the open one, with the reasons it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RelatedNote {
    pub path: String,
    pub title: String,
    pub score: u32,
    /// Why the note is related, strongest first: `links both ways`, `links here`, `linked from
    /// here`, `both linked from X`, `2 shared tags`.
    pub reasons: Vec<String>,
}

const SCORE_BOTH_WAYS: u32 = 100;
const SCORE_BACKLINK: u32 = 60;
const SCORE_OUTGOING: u32 = 50;
const SCORE_CO_LINKED: u32 = 15;
const SCORE_SHARED_TAG: u32 = 5;
/// Most entries `related` returns.
pub const RELATED_LIMIT: usize = 50;

#[derive(Default)]
struct Closeness {
    backlink: bool,
    outgoing: bool,
    /// Notes that link to both the open note and this one.
    co_linkers: BTreeSet<String>,
    shared_tags: u32,
}

/// Notes close to `path`, nearest first: linked in both directions, backlinks, outgoing links,
/// notes linked from the same notes as `path`, notes sharing tags. Each carries its score and the
/// reasons; ties are ordered by path. At most `RELATED_LIMIT` entries.
pub fn related(conn: &Connection, path: &str) -> rusqlite::Result<Vec<RelatedNote>> {
    let mut found: HashMap<String, Closeness> = HashMap::new();

    let mut stmt = conn.prepare(
        "SELECT DISTINCT l.resolved FROM links l JOIN notes n ON n.id = l.source_id
         WHERE n.path = ?1 AND l.resolved IS NOT NULL AND l.resolved <> ?1",
    )?;
    for row in stmt.query_map([path], |r| r.get::<_, String>(0))? {
        found.entry(row?).or_default().outgoing = true;
    }

    let mut stmt = conn.prepare(
        "SELECT DISTINCT n.path FROM links l JOIN notes n ON n.id = l.source_id
         WHERE l.resolved = ?1 AND n.path <> ?1",
    )?;
    for row in stmt.query_map([path], |r| r.get::<_, String>(0))? {
        found.entry(row?).or_default().backlink = true;
    }

    // Notes that a linking note points to besides this one.
    let mut stmt = conn.prepare(
        "SELECT DISTINCT n.path, l2.resolved
         FROM links l1 JOIN notes n ON n.id = l1.source_id
         JOIN links l2 ON l2.source_id = l1.source_id
         WHERE l1.resolved = ?1 AND n.path <> ?1
           AND l2.resolved IS NOT NULL AND l2.resolved <> ?1
         ORDER BY n.path",
    )?;
    for row in stmt.query_map([path], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })? {
        let (linker, other) = row?;
        found.entry(other).or_default().co_linkers.insert(linker);
    }

    let mut stmt = conn.prepare(
        "SELECT n2.path, COUNT(DISTINCT t2.folded)
         FROM notes n1 JOIN tags t1 ON t1.note_id = n1.id
         JOIN tags t2 ON t2.folded = t1.folded
         JOIN notes n2 ON n2.id = t2.note_id
         WHERE n1.path = ?1 AND n2.path <> ?1
         GROUP BY n2.path",
    )?;
    for row in stmt.query_map([path], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })? {
        let (other, count) = row?;
        found.entry(other).or_default().shared_tags = count as u32;
    }

    let mut title_stmt = conn.prepare_cached("SELECT title FROM notes WHERE path = ?1")?;
    let mut title_of = |p: &str| -> rusqlite::Result<Option<String>> {
        title_stmt.query_row([p], |r| r.get(0)).optional()
    };

    let mut out = Vec::new();
    for (other, c) in found {
        // A link target that is no note (an attachment, say) has no title: not listed.
        let Some(title) = title_of(&other)? else {
            continue;
        };
        let mut score = 0;
        let mut reasons = Vec::new();
        if c.backlink && c.outgoing {
            score += SCORE_BOTH_WAYS;
            reasons.push("links both ways".to_string());
        } else if c.backlink {
            score += SCORE_BACKLINK;
            reasons.push("links here".to_string());
        } else if c.outgoing {
            score += SCORE_OUTGOING;
            reasons.push("linked from here".to_string());
        }
        if let Some(first) = c.co_linkers.iter().next() {
            score += SCORE_CO_LINKED * c.co_linkers.len().min(3) as u32;
            let name = title_of(first)?.unwrap_or_else(|| first.clone());
            reasons.push(match c.co_linkers.len() {
                1 => format!("both linked from {name}"),
                n => format!("both linked from {name} and {} more", n - 1),
            });
        }
        if c.shared_tags > 0 {
            score += SCORE_SHARED_TAG * c.shared_tags.min(5);
            reasons.push(match c.shared_tags {
                1 => "1 shared tag".to_string(),
                n => format!("{n} shared tags"),
            });
        }
        if reasons.is_empty() {
            continue;
        }
        out.push(RelatedNote {
            path: other,
            title,
            score,
            reasons,
        });
    }
    out.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.path.cmp(&b.path)));
    out.truncate(RELATED_LIMIT);
    Ok(out)
}

/// A plain-text mention of a note's title or alias in another note.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UnlinkedMention {
    /// The note holding the mention.
    pub source: String,
    /// 1-based line.
    pub line: usize,
    /// Byte range of the mention in that line.
    pub start: usize,
    pub end: usize,
    /// The trimmed line.
    pub context: String,
    /// The mention as written.
    pub text: String,
}

/// Mentions of the title or an alias of `path` in the other notes, as plain text: not inside code,
/// comments, frontmatter or a link. Reads the note bodies kept for full text search.
pub fn unlinked_mentions(conn: &Connection, path: &str) -> rusqlite::Result<Vec<UnlinkedMention>> {
    let Some((title, aliases)) = conn
        .query_row(
            "SELECT title, aliases FROM notes WHERE path = ?1",
            [path],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
    else {
        return Ok(Vec::new());
    };
    let mut terms = vec![title];
    terms.extend(serde_json::from_str::<Vec<String>>(&aliases).unwrap_or_default());
    let mut stmt = conn.prepare(&format!(
        "SELECT n.path, f.body FROM notes n JOIN notes_fts f ON f.rowid = n.id
             WHERE n.path <> ?1 AND {NOT_HIGHLIGHT} ORDER BY n.path"
    ))?;
    let mut rows = stmt.query([path])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let (source, body): (String, String) = (row.get(0)?, row.get(1)?);
        for m in crate::vault::mentions::find(&body, &terms) {
            out.push(UnlinkedMention {
                source: source.clone(),
                line: m.line,
                start: m.start,
                end: m.end,
                context: m.context,
                text: m.text,
            });
        }
    }
    Ok(out)
}

/// The notes that link to any of `paths` (resolved targets), each once, sorted. Includes notes
/// that link to themselves.
pub fn referrers(conn: &Connection, paths: &[String]) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare_cached(
        "SELECT DISTINCT n.path FROM links l JOIN notes n ON n.id = l.source_id WHERE l.resolved = ?1",
    )?;
    let mut out = std::collections::BTreeSet::new();
    for path in paths {
        for row in stmt.query_map(params![path], |r| r.get::<_, String>(0))? {
            out.insert(row?);
        }
    }
    Ok(out.into_iter().collect())
}

/// A note holding a property, with that property's typed value.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PropertyMatch {
    pub path: String,
    pub title: String,
    pub value: Value,
}

/// True when `value` equals `wanted` (case-insensitive, compared as text) or, for a list,
/// contains it.
fn value_matches(value: &Value, wanted: &str) -> bool {
    let wanted = wanted.to_lowercase();
    match value {
        Value::Array(items) => items.iter().any(|v| value_matches(v, &wanted)),
        Value::String(s) => s.to_lowercase() == wanted,
        Value::Null => false,
        other => other.to_string().to_lowercase() == wanted,
    }
}

/// Notes with the frontmatter property `key` (case-insensitive), sorted by path. With `value`,
/// only those whose value equals it or, for a list property, contains it.
pub fn notes_by_property(
    conn: &Connection,
    key: &str,
    value: Option<&str>,
) -> rusqlite::Result<Vec<PropertyMatch>> {
    let mut stmt = conn.prepare(
        "SELECT n.path, n.title, p.value FROM properties p JOIN notes n ON n.id = p.note_id
         WHERE lower(p.key) = lower(?1) AND n.path NOT LIKE '.nixe/highlights/%'
         ORDER BY n.path, p.rowid",
    )?;
    let rows = stmt.query_map([key], |r| {
        let raw: String = r.get(2)?;
        Ok(PropertyMatch {
            path: r.get(0)?,
            title: r.get(1)?,
            value: serde_json::from_str(&raw).unwrap_or(Value::Null),
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        let row = row?;
        if value.is_none_or(|w| value_matches(&row.value, w)) {
            out.push(row);
        }
    }
    Ok(out)
}

/// The `type: link` notes with their `url` as written (path, URL), sorted by path. Notes saved
/// before the normal form of `links::url` existed have their URL as written too.
pub fn link_note_urls(conn: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
    let links: std::collections::BTreeSet<String> = notes_by_property(conn, "type", Some("link"))?
        .into_iter()
        .map(|m| m.path)
        .collect();
    Ok(notes_by_property(conn, "url", None)?
        .into_iter()
        .filter(|m| links.contains(&m.path))
        .filter_map(|m| m.value.as_str().map(|u| (m.path.clone(), u.to_string())))
        .collect())
}

/// Every tag with the number of notes using it, most used first. Tags that differ only in case are
/// one, spelled like the first of them in byte order (`Work` before `work`).
pub fn tags(conn: &Connection) -> rusqlite::Result<Vec<TagCount>> {
    let mut stmt = conn.prepare(
        "SELECT MIN(t.tag), COUNT(DISTINCT t.note_id) AS c FROM tags t JOIN notes n ON n.id = t.note_id
         WHERE n.path NOT LIKE '.nixe/highlights/%' GROUP BY t.folded ORDER BY c DESC, t.folded",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(TagCount {
            tag: r.get(0)?,
            count: r.get::<_, i64>(1)? as usize,
        })
    })?;
    rows.collect()
}

/// A property name of the notes with the number of notes that have it and the type of its values.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PropertyCount {
    pub name: String,
    pub count: usize,
    /// `text`, `number`, `checkbox`, `date` or `list`; mixed types are `text`.
    #[serde(rename = "type")]
    pub kind: String,
}

/// A distinct value of a property with the number of notes that have it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PropertyValueCount {
    pub value: String,
    pub count: usize,
}

/// The most distinct values `property_values` returns.
const MAX_PROPERTY_VALUES: usize = 200;

/// The property rows `(note_id, key, type, value)` of the notes in `folder` (vault-relative, the
/// notes below it included; `None` or empty: all), highlights left out.
fn property_rows(
    conn: &Connection,
    folder: Option<&str>,
) -> rusqlite::Result<Vec<(i64, String, String, String)>> {
    let folder = folder.map(|f| f.trim_matches('/')).unwrap_or("");
    let mut stmt = conn.prepare(
        "SELECT p.note_id, p.key, p.type, p.value FROM properties p JOIN notes n ON n.id = p.note_id
         WHERE n.path NOT LIKE '.nixe/highlights/%'
           AND (?1 = '' OR substr(n.path, 1, length(?1) + 1) = ?1 || '/')
         ORDER BY p.rowid",
    )?;
    let rows = stmt.query_map([folder], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
    })?;
    rows.collect()
}

/// The property names of the notes (case-insensitive, spelled like their first use) with the number
/// of notes that have each, most used first. `folder` limits it to the notes in it and below.
pub fn properties(conn: &Connection, folder: Option<&str>) -> rusqlite::Result<Vec<PropertyCount>> {
    use std::collections::HashSet;
    struct Acc {
        name: String,
        notes: HashSet<i64>,
        kinds: BTreeSet<String>,
    }
    let mut by_name: HashMap<String, Acc> = HashMap::new();
    for (id, key, kind, _) in property_rows(conn, folder)? {
        let acc = by_name.entry(key.to_lowercase()).or_insert_with(|| Acc {
            name: key,
            notes: HashSet::new(),
            kinds: BTreeSet::new(),
        });
        acc.notes.insert(id);
        acc.kinds.insert(kind);
    }
    let mut out: Vec<PropertyCount> = by_name
        .into_values()
        .map(|a| PropertyCount {
            name: a.name,
            count: a.notes.len(),
            kind: if a.kinds.len() == 1 {
                a.kinds.into_iter().next().unwrap_or_default()
            } else {
                "text".to_string()
            },
        })
        .collect();
    out.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(out)
}

/// The distinct values of the property `name` (case-insensitive) with the number of notes that have
/// each (a list contributes its items), most used first, at most 200. `folder` limits it.
pub fn property_values(
    conn: &Connection,
    name: &str,
    folder: Option<&str>,
) -> rusqlite::Result<Vec<PropertyValueCount>> {
    use std::collections::HashSet;
    let mut counts: HashMap<String, HashSet<i64>> = HashMap::new();
    for (id, key, _, raw) in property_rows(conn, folder)? {
        if key.to_lowercase() != name.to_lowercase() {
            continue;
        }
        let value: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
        let items = match value {
            Value::Array(items) => items,
            other => vec![other],
        };
        for item in items {
            let text = match item {
                Value::Null => continue,
                Value::String(s) => s,
                other => other.to_string(),
            };
            if !text.is_empty() {
                counts.entry(text).or_default().insert(id);
            }
        }
    }
    let mut out: Vec<PropertyValueCount> = counts
        .into_iter()
        .map(|(value, notes)| PropertyValueCount {
            value,
            count: notes.len(),
        })
        .collect();
    out.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value)));
    out.truncate(MAX_PROPERTY_VALUES);
    Ok(out)
}

/// `s` with the wildcards of `LIKE … ESCAPE '\'` escaped.
fn like(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

/// The `LIKE … ESCAPE '\'` pattern of a vault-relative path prefix; `None` when it is empty.
pub(super) fn path_pattern(path: &str) -> Option<String> {
    let prefix = path.trim_start_matches("./").trim_start_matches('/');
    (!prefix.is_empty()).then(|| format!("{}%", like(prefix)))
}

/// Notes carrying every tag in `tags` (a tag also matches its nested tags, case-insensitive)
/// below the vault-relative prefix `path` (empty: everywhere), sorted by path.
pub fn notes_filtered(
    conn: &Connection,
    tags: &[String],
    path: &str,
) -> rusqlite::Result<Vec<NoteSummary>> {
    let mut sql = format!("SELECT n.path, n.title, n.aliases FROM notes n WHERE {NOT_HIGHLIGHT}");
    let mut args: Vec<String> = Vec::new();
    for tag in tags {
        let tag = fold_case(tag.trim_start_matches('#').trim_end_matches('/'));
        sql.push_str(
            " AND EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id \
             AND (t.folded = ? OR t.folded LIKE ? ESCAPE '\\'))",
        );
        args.push(tag.clone());
        args.push(format!("{}/%", like(&tag)));
    }
    if let Some(pattern) = path_pattern(path) {
        sql.push_str(" AND n.path LIKE ? ESCAPE '\\'");
        args.push(pattern);
    }
    sql.push_str(" ORDER BY n.path");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(args), |r| {
        let aliases: String = r.get(2)?;
        Ok(NoteSummary {
            path: r.get(0)?,
            title: r.get(1)?,
            aliases: serde_json::from_str(&aliases).unwrap_or_default(),
        })
    })?;
    rows.collect()
}
