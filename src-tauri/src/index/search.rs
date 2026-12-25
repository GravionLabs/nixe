//! Vault-wide full-text search over titles, aliases and bodies: query translation to FTS5 and
//! result snippets.

use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use serde::Serialize;

use crate::diacritics::fold_match;

pub use super::query::{parse_query, Query};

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
    let q = parse_query(input);
    // A single vault has no roots: a query of `root:` operands alone selects nothing.
    if !q.has_note_terms() {
        return Ok(Vec::new());
    }
    candidates(conn, &q, Some(MAX_HITS))?
        .into_iter()
        .map(|c| hit(conn, &q, c))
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
    let q = parse_query(input);
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let mut all: Vec<(usize, Candidate)> = Vec::new();
    for (i, root) in roots.iter().enumerate() {
        if !q.names_root(root.name) {
            continue;
        }
        for c in candidates(root.conn, &q, Some(MAX_HITS))? {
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
            let root = &roots[i];
            let mut h = hit(root.conn, &q, c)?;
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
pub fn matching_notes(roots: &[SearchRoot], input: &str) -> rusqlite::Result<Vec<GraphMatch>> {
    let q = parse_query(input);
    let mut out = Vec::new();
    if q.is_empty() {
        return Ok(out);
    }
    for (i, root) in roots.iter().enumerate() {
        if !q.names_root(root.name) {
            continue;
        }
        out.extend(
            candidates(root.conn, &q, None)?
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

fn candidates(
    conn: &Connection,
    q: &Query,
    limit: Option<usize>,
) -> rusqlite::Result<Vec<Candidate>> {
    // Operands that only name a root leave every note of the root.
    let rank = if q.fts.is_some() { RANK } else { "0.0" };
    let mut sql = format!(
        "SELECT n.id, n.path, n.title, COALESCE(f.mtime_ns / 1000000, 0), {rank} FROM notes n \
         LEFT JOIN files f ON f.path = n.path"
    );
    let mut args: Vec<Sql> = Vec::new();
    let mut wheres: Vec<String> = Vec::new();
    if let Some(fts) = &q.fts {
        sql.push_str(" JOIN notes_fts ON notes_fts.rowid = n.id");
        wheres.push("notes_fts MATCH ?".into());
        args.push(fts.clone().into());
    }
    const TAGGED: &str = "EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id \
        AND (t.folded = ? OR t.folded LIKE ? ESCAPE '\\'))";
    const IN_PATH: &str = "n.path LIKE ? ESCAPE '\\'";
    for (tags, not) in [(&q.tags, ""), (&q.not.tags, "NOT ")] {
        for tag in tags {
            wheres.push(format!("{not}{TAGGED}"));
            args.push(tag.clone().into());
            args.push(format!("{}/%", escape_like(tag)).into());
        }
    }
    for (paths, not) in [(&q.paths, ""), (&q.not.paths, "NOT ")] {
        for path in paths {
            wheres.push(format!("{not}{IN_PATH}"));
            args.push(format!("{}%", escape_like(path)).into());
        }
    }
    if let Some(fts) = &q.not.fts {
        wheres.push("n.id NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?)".into());
        args.push(fts.clone().into());
    }
    if wheres.is_empty() {
        wheres.push("1".into());
    }
    sql.push_str(" WHERE ");
    sql.push_str(&wheres.join(" AND "));
    // Without text terms the rank is the same for every note.
    sql.push_str(&format!(" ORDER BY {rank}, n.path"));
    // The file name is compared here: SQLite folds the case of ASCII letters only. So the limit
    // applies after the filter.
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
    rows.filter(|c| c.as_ref().map_or(true, |c| q.keeps_file(&c.path)))
        .take(limit.unwrap_or(usize::MAX))
        .collect()
}

fn hit(conn: &Connection, q: &Query, c: Candidate) -> rusqlite::Result<SearchHit> {
    let (snippets, matches) = if q.terms.is_empty() {
        (Vec::new(), 0)
    } else {
        let body: String =
            conn.query_row("SELECT body FROM notes_fts WHERE rowid = ?1", [c.id], |r| {
                r.get(0)
            })?;
        snippets(&body, &q.terms)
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
