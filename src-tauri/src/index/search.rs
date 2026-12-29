//! Vault-wide full-text search over titles, aliases and bodies: query translation to FTS5 and
//! result snippets.

use std::collections::{HashMap, HashSet};

use rusqlite::{params_from_iter, types::Value as Sql, Connection, Params};
use serde::Serialize;

use crate::diacritics::fold_match;

pub use super::query::{parse_query, Expr, Leaf};
use super::query_eval::matching;
use super::read::value_matches;
pub use super::search_run::{SearchError, Stop};
use super::{tags::fold_case, NOT_HIGHLIGHT};

/// Notes returned per search.
pub const MAX_HITS: usize = 50;
/// Snippets shown per note.
const MAX_SNIPPETS: usize = 3;
/// Characters kept around a match.
const CONTEXT_CHARS: usize = 60;
/// Order of the text hits, lower is better: BM25 with the weights of `title`, `aliases` and `body`.
/// The weights are large so that a title or alias hit beats a term the body merely repeats.
const RANK: &str = "bm25(notes_fts, 100.0, 50.0, 1.0)";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SearchSnippet {
    /// 1-based line of the match.
    pub line: usize,
    /// The line, shortened around the match, with matches wrapped in `\u{1}` … `\u{2}`.
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    /// Modification time of the file in milliseconds since the Unix epoch (0 when unknown).
    pub modified: i64,
    /// Lines of the note that match; `snippets` shows the first few of them.
    pub matches: usize,
    pub snippets: Vec<SearchSnippet>,
    /// Name of the root the note is in; set by a workspace search only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
    /// Absolute path of that root; set by a workspace search only.
    #[serde(rename = "rootPath", skip_serializing_if = "Option::is_none")]
    pub root_path: Option<String>,
    /// Set for a highlight file (#828): the source it marks; `title` is then the name of the source.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<HighlightRef>,
}

/// The source and the id of the highlight a search hit is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HighlightRef {
    pub id: String,
    pub kind: String,
    /// Name of the workspace root of the source.
    pub root: String,
    /// Path of the source relative to that root.
    pub path: String,
}

/// A note that matches, before its snippets are cut.
struct Candidate {
    id: i64,
    path: String,
    title: String,
    modified: i64,
    /// FTS5 rank (lower is better); 0 without text terms.
    rank: f64,
}

/// Notes matching `query`, best first, with up to three matching lines each.
pub fn search(conn: &Connection, input: &str) -> rusqlite::Result<Vec<SearchHit>> {
    search_until(conn, input, &Stop::never()).map_err(SearchError::of_unlimited)
}

/// `search` that `stop` may end between two notes.
pub fn search_until(
    conn: &Connection,
    input: &str,
    stop: &Stop,
) -> Result<Vec<SearchHit>, SearchError> {
    // A single vault has no roots: a query of `root:` operands alone selects nothing.
    let Some(q) = parse_query(input).without_roots() else {
        return Ok(Vec::new());
    };
    let terms = highlights(&q);
    candidates(conn, &q, None, Some(MAX_HITS), stop)?
        .into_iter()
        .map(|c| {
            stop.check()?;
            Ok(hit(conn, &terms, c)?)
        })
        .collect()
}

/// One folder of a workspace search.
pub struct SearchRoot<'a> {
    pub name: &'a str,
    pub path: &'a str,
    pub conn: &'a Connection,
}

/// Notes of all `roots` matching `input`, best first (the rank of the FTS index decides, ties go
/// by root order and path), at most `MAX_HITS`; each hit names its root. A `root:` operand keeps
/// only the roots it names. Snippets are cut for the winners only.
pub fn search_roots(roots: &[SearchRoot], input: &str) -> rusqlite::Result<Vec<SearchHit>> {
    search_roots_until(roots, input, &Stop::never()).map_err(SearchError::of_unlimited)
}

/// `search_roots` that `stop` may end between two notes.
pub fn search_roots_until(
    roots: &[SearchRoot],
    input: &str,
    stop: &Stop,
) -> Result<Vec<SearchHit>, SearchError> {
    let q = parse_query(input);
    let terms = highlights(&q);
    let mut all: Vec<(usize, Candidate)> = Vec::new();
    for (i, root) in roots.iter().enumerate() {
        for c in candidates(root.conn, &q, Some(root.name), Some(MAX_HITS), stop)? {
            all.push((i, c));
        }
    }
    all.sort_by(|(ia, a), (ib, b)| {
        a.rank
            .total_cmp(&b.rank)
            .then(ia.cmp(ib))
            .then_with(|| a.path.cmp(&b.path))
    });
    all.truncate(MAX_HITS);
    all.into_iter()
        .map(|(i, c)| {
            stop.check()?;
            let root = &roots[i];
            let mut h = hit(root.conn, &terms, c)?;
            h.root = Some(root.name.to_string());
            h.root_path = Some(root.path.to_string());
            Ok(h)
        })
        .collect()
}

/// A note that matches a graph filter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GraphMatch {
    /// Position of the root of the note in the searched roots.
    pub root: usize,
    pub path: String,
}

/// Every note of `roots` matching `input`, without a limit and without snippets (#1225), in the
/// syntax of `search_roots`. Hidden files (highlight files included) are no notes here.
#[cfg(test)]
pub fn matching_notes(roots: &[SearchRoot], input: &str) -> rusqlite::Result<Vec<GraphMatch>> {
    matching_notes_until(roots, input, &Stop::never()).map_err(SearchError::of_unlimited)
}

/// `matching_notes` that `stop` may end.
pub fn matching_notes_until(
    roots: &[SearchRoot],
    input: &str,
    stop: &Stop,
) -> Result<Vec<GraphMatch>, SearchError> {
    let q = parse_query(input);
    let mut out = Vec::new();
    for (i, root) in roots.iter().enumerate() {
        out.extend(
            candidates(root.conn, &q, Some(root.name), None, stop)?
                .into_iter()
                .filter(|c| !super::read::is_hidden(&c.path))
                .map(|c| GraphMatch {
                    root: i,
                    path: c.path,
                }),
        );
    }
    Ok(out)
}

/// The notes of one index that match `q`, best first; `root` is the name of its workspace root.
fn candidates(
    conn: &Connection,
    q: &Expr,
    root: Option<&str>,
    limit: Option<usize>,
    stop: &Stop,
) -> Result<Vec<Candidate>, SearchError> {
    let notes: HashMap<i64, String> = conn
        .prepare_cached("SELECT id, path FROM notes")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let all = notes.keys().copied().collect();
    let found = matching(q, &all, |leaf, possible| {
        stop.check()?;
        Ok::<_, SearchError>(answer(conn, &notes, root, leaf, possible)?)
    })?;
    if found.is_empty() {
        return Ok(Vec::new());
    }
    Ok(ranked(conn, q, &found, limit)?)
}

/// The notes one leaf is true for; it may leave out those that are not `possible` anymore.
fn answer(
    conn: &Connection,
    notes: &HashMap<i64, String>,
    root: Option<&str>,
    leaf: &Leaf,
    possible: &HashSet<i64>,
) -> rusqlite::Result<HashSet<i64>> {
    match leaf {
        Leaf::Text(term) if term.ignored => Ok(possible.clone()),
        Leaf::Text(term) => ids(
            conn,
            "SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?1",
            [&term.fts],
        ),
        Leaf::Tag(tag) => ids(
            conn,
            "SELECT note_id FROM tags WHERE folded = ?1 OR folded LIKE ?2 ESCAPE '\\'",
            [tag.clone(), format!("{}/%", escape_like(tag))],
        ),
        Leaf::Path(path) => ids(
            conn,
            "SELECT id FROM notes WHERE path LIKE ?1 ESCAPE '\\'",
            [format!("{}%", escape_like(path))],
        ),
        // The file name is compared here: SQLite folds the case of ASCII letters only.
        Leaf::File(part) => Ok(possible
            .iter()
            .copied()
            .filter(|id| {
                notes.get(id).is_some_and(|path| {
                    let name = path.rsplit('/').next().unwrap_or(path);
                    name.to_lowercase().contains(part)
                })
            })
            .collect()),
        Leaf::Root(name) if root.is_some_and(|r| name.eq_ignore_ascii_case(r)) => {
            Ok(possible.clone())
        }
        Leaf::Root(_) => Ok(HashSet::new()),
        Leaf::Property { name, value } => with_property(conn, name, value.as_deref()),
    }
}

/// The notes with the property `name` and, when given, the `value`; highlight files have none.
fn with_property(
    conn: &Connection,
    name: &str,
    value: Option<&str>,
) -> rusqlite::Result<HashSet<i64>> {
    let sql = format!(
        "SELECT p.note_id, p.key, p.value FROM properties p JOIN notes n ON n.id = p.note_id \
         WHERE {NOT_HIGHLIGHT}"
    );
    let mut statement = conn.prepare_cached(&sql)?;
    let mut rows = statement.query([])?;
    let mut found = HashSet::new();
    // The names are compared here: SQLite folds the case of ASCII letters only.
    while let Some(row) = rows.next()? {
        if fold_case(&row.get::<_, String>(1)?) != name {
            continue;
        }
        let matches = match value {
            Some(wanted) => {
                let raw: String = row.get(2)?;
                value_matches(&serde_json::from_str(&raw).unwrap_or_default(), wanted)
            }
            None => true,
        };
        if matches {
            found.insert(row.get(0)?);
        }
    }
    Ok(found)
}

fn ids(conn: &Connection, sql: &str, args: impl Params) -> rusqlite::Result<HashSet<i64>> {
    conn.prepare_cached(sql)?
        .query_map(args, |r| r.get(0))?
        .collect()
}

/// The notes of `found` in the order of the hits: by the rank of the terms, then by path.
fn ranked(
    conn: &Connection,
    q: &Expr,
    found: &HashSet<i64>,
    limit: Option<usize>,
) -> rusqlite::Result<Vec<Candidate>> {
    // bm25 adds up the phrases of the expression, so joining them with `OR` keeps the rank of a
    // note that has all of them.
    let terms: Vec<&str> = q.terms().iter().map(|t| t.fts.as_str()).collect();
    let mut args: Vec<Sql> = Vec::new();
    let (with, rank, join) = if terms.is_empty() {
        // Without text terms the rank is the same for every note.
        (String::new(), "0.0", "")
    } else {
        args.push(terms.join(" OR ").into());
        let with = format!(
            "WITH hits AS MATERIALIZED (SELECT rowid AS id, {RANK} AS rank FROM notes_fts \
             WHERE notes_fts MATCH ?) "
        );
        (
            with,
            "COALESCE(h.rank, 0.0)",
            "LEFT JOIN hits h ON h.id = n.id",
        )
    };
    let sql = format!(
        "{with}SELECT n.id, n.path, n.title, COALESCE(f.mtime_ns / 1000000, 0), {rank} AS score \
         FROM notes n LEFT JOIN files f ON f.path = n.path {join} \
         WHERE n.id IN (SELECT value FROM json_each(?)) ORDER BY score, n.path LIMIT ?"
    );
    let listed: Vec<String> = found.iter().map(i64::to_string).collect();
    args.push(format!("[{}]", listed.join(",")).into());
    // A negative limit is none.
    args.push(limit.map_or(-1, |l| l as i64).into());
    let mut statement = conn.prepare_cached(&sql)?;
    let rows = statement.query_map(params_from_iter(args), |r| {
        Ok(Candidate {
            id: r.get(0)?,
            path: r.get(1)?,
            title: r.get(2)?,
            modified: r.get(3)?,
            rank: r.get(4)?,
        })
    })?;
    rows.collect()
}

/// The words and phrases to mark in the hits of `q`.
fn highlights(q: &Expr) -> Vec<String> {
    q.terms().iter().map(|t| t.highlight.clone()).collect()
}

fn hit(conn: &Connection, terms: &[String], c: Candidate) -> rusqlite::Result<SearchHit> {
    let (snippets, matches) = if terms.is_empty() {
        (Vec::new(), 0)
    } else {
        let body: String =
            conn.query_row("SELECT body FROM notes_fts WHERE rowid = ?1", [c.id], |r| {
                r.get(0)
            })?;
        snippets(&body, terms)
    };
    let (mut title, mut highlight) = (c.title, None);
    if super::is_highlight(&c.path) {
        // The hit names the source; a damaged file keeps its own name.
        let body: String =
            conn.query_row("SELECT body FROM notes_fts WHERE rowid = ?1", [c.id], |r| {
                r.get(0)
            })?;
        let id = c
            .path
            .rsplit('/')
            .next()
            .unwrap_or("")
            .trim_end_matches(".md");
        if let Some(h) = crate::highlights::parse_file(id, &body) {
            title = h.path.rsplit('/').next().unwrap_or(&h.path).to_string();
            highlight = Some(HighlightRef {
                id: h.id,
                kind: serde_json::to_value(h.kind)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_string))
                    .unwrap_or_default(),
                root: h.root,
                path: h.path,
            });
        }
    }
    Ok(SearchHit {
        path: c.path,
        title,
        modified: c.modified,
        matches,
        snippets,
        root: None,
        root_path: None,
        highlight,
    })
}

fn escape_like(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

/// The first lines of `body` containing a term, each shortened around its first match.
fn snippets(body: &str, terms: &[String]) -> (Vec<SearchSnippet>, usize) {
    let mut out = Vec::new();
    let mut matches = 0;
    for (i, line) in body.lines().enumerate() {
        let chars: Vec<char> = line.chars().collect();
        // The line as the index compares it, with the position of each char in the line.
        let (folded, at): (Vec<char>, Vec<usize>) = chars
            .iter()
            .enumerate()
            .filter_map(|(i, c)| Some((fold_match(*c)?, i)))
            .unzip();
        // A range ends before the next kept char, so it takes the marks of its last letter.
        let position = |i: usize| at.get(i).copied().unwrap_or(chars.len());
        let ranges: Vec<(usize, usize)> = match_ranges(&folded, terms)
            .into_iter()
            .map(|(s, e)| (position(s), position(e)))
            .collect();
        if ranges.is_empty() {
            continue;
        }
        matches += 1;
        if out.len() == MAX_SNIPPETS {
            continue;
        }
        let start = ranges[0].0.saturating_sub(CONTEXT_CHARS);
        let end = (ranges[0].1 + CONTEXT_CHARS * 2).min(chars.len());
        let mut text = String::new();
        if start > 0 {
            text.push('…');
        }
        let mut pos = start;
        for (s, e) in ranges.iter().filter(|(s, _)| *s >= start && *s < end) {
            if *s < pos {
                continue;
            }
            let e = (*e).min(end);
            text.extend(&chars[pos..*s]);
            text.push('\u{1}');
            text.extend(&chars[*s..e]);
            text.push('\u{2}');
            pos = e;
        }
        text.extend(&chars[pos..end]);
        if end < chars.len() {
            text.push('…');
        }
        out.push(SearchSnippet {
            line: i + 1,
            text: text.trim().to_string(),
        });
    }
    (out, matches)
}

/// Sorted, non-overlapping `[start, end)` char ranges where a term occurs in a folded line. A word
/// term also matches as a prefix, like the FTS query does.
fn match_ranges(line: &[char], terms: &[String]) -> Vec<(usize, usize)> {
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    for term in terms {
        let t: Vec<char> = term.chars().filter_map(fold_match).collect();
        if t.is_empty() || t.len() > line.len() {
            continue;
        }
        let mut i = 0;
        while i + t.len() <= line.len() {
            let word_start = i == 0 || !line[i - 1].is_alphanumeric();
            if word_start && line[i..i + t.len()] == t[..] {
                let mut end = i + t.len();
                while end < line.len() && line[end].is_alphanumeric() && !term.contains(' ') {
                    end += 1;
                }
                ranges.push((i, end));
                i = end;
            } else {
                i += 1;
            }
        }
    }
    ranges.sort();
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for r in ranges {
        match merged.last_mut() {
            Some(last) if r.0 < last.1 => last.1 = last.1.max(r.1),
            _ => merged.push(r),
        }
    }
    merged
}
