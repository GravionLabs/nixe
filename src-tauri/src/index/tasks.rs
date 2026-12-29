//! The tasks of the vault (`- [ ]` lines), filtered by folder, tag and text for the Tasks view, and
//! as `task:`, `task-todo:` and `task-done:` of the search ask for them.

use std::collections::HashSet;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::health::in_folder;
use super::query::Expr;
use super::read::path_pattern;
use super::search_run::{SearchError, Stop};
use super::text_match;

/// Which tasks to list; the default is every open task.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct TaskFilter {
    /// Part of the task text, case-insensitive.
    pub text: String,
    /// Vault-relative path prefix of the note.
    pub path: String,
    /// Tags on the line of the task or in the frontmatter of its note; all must match.
    pub tags: Vec<String>,
    /// Also the done tasks.
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TaskRow {
    pub path: String,
    pub title: String,
    /// 1-based.
    pub line: usize,
    pub text: String,
    pub done: bool,
    /// The nearest heading above the task.
    pub heading: Option<String>,
    /// The line as it is in the note.
    pub source: String,
}

/// The tasks `filter` lets through, sorted by path and line, without those of the notes in
/// `template_folder`. Text and tags are compared here: `lower` of SQLite knows only ASCII.
pub fn tasks(
    conn: &Connection,
    filter: &TaskFilter,
    template_folder: Option<&str>,
) -> rusqlite::Result<Vec<TaskRow>> {
    let wanted_text = filter.text.to_lowercase();
    let wanted_tags: Vec<String> = filter
        .tags
        .iter()
        .map(|t| {
            t.trim_start_matches('#')
                .trim_end_matches('/')
                .to_lowercase()
        })
        .collect();
    let mut stmt = conn.prepare(
        "SELECT n.path, n.title, t.line, t.text, t.done, t.heading, t.source, t.tags
         FROM tasks t JOIN notes n ON n.id = t.note_id
         WHERE (?1 OR NOT t.done) AND (?2 IS NULL OR n.path LIKE ?2 ESCAPE '\\')
         ORDER BY n.path, t.line",
    )?;
    let rows = stmt.query_map(
        rusqlite::params![filter.done, path_pattern(&filter.path)],
        |r| {
            let row = TaskRow {
                path: r.get(0)?,
                title: r.get(1)?,
                line: r.get::<_, i64>(2)? as usize,
                text: r.get(3)?,
                done: r.get(4)?,
                heading: r.get(5)?,
                source: r.get(6)?,
            };
            Ok((row, r.get::<_, String>(7)?))
        },
    )?;
    let mut out = Vec::new();
    for row in rows {
        let (row, tags) = row?;
        if template_folder.is_some_and(|f| in_folder(&row.path, f))
            || !row.text.to_lowercase().contains(&wanted_text)
        {
            continue;
        }
        let tags: Vec<String> = serde_json::from_str(&tags).unwrap_or_default();
        if wanted_tags
            .iter()
            .all(|w| tags.iter().any(|t| tag_matches(t, w)))
        {
            out.push(row);
        }
    }
    Ok(out)
}

/// Whether `tag` is the lowercase `wanted` or nested below it.
fn tag_matches(tag: &str, wanted: &str) -> bool {
    tag.to_lowercase()
        .strip_prefix(wanted)
        .is_some_and(|rest| !wanted.is_empty() && (rest.is_empty() || rest.starts_with('/')))
}

/// The notes with a task of the state `done` (`None`: any) whose text satisfies `inner`; `stop` may
/// end it between two tasks. Templates count, as the search finds them.
pub(super) fn notes_with(
    conn: &Connection,
    done: Option<bool>,
    inner: &Expr,
    stop: &Stop,
) -> Result<HashSet<i64>, SearchError> {
    let mut statement =
        conn.prepare_cached("SELECT note_id, text FROM tasks WHERE ?1 IS NULL OR done = ?1")?;
    let mut rows = statement.query([done])?;
    let mut found = HashSet::new();
    while let Some(row) = rows.next()? {
        stop.check()?;
        let id = row.get(0)?;
        if !found.contains(&id) && text_match::task_matches(inner, &row.get::<_, String>(1)?) {
            found.insert(id);
        }
    }
    Ok(found)
}

/// The 1-based line of each task of the note `id` that satisfies one of `wanted`, with what it
/// satisfies.
pub(super) fn matching_lines<'a>(
    conn: &Connection,
    id: i64,
    wanted: &[(Option<bool>, &'a Expr)],
) -> rusqlite::Result<Vec<(usize, &'a Expr)>> {
    let mut found = Vec::new();
    for &(done, inner) in wanted {
        let mut statement = conn.prepare_cached(
            "SELECT line, text FROM tasks WHERE note_id = ?1 AND (?2 IS NULL OR done = ?2)",
        )?;
        let mut rows = statement.query(rusqlite::params![id, done])?;
        while let Some(row) = rows.next()? {
            if text_match::task_matches(inner, &row.get::<_, String>(1)?) {
                found.push((row.get::<_, i64>(0)? as usize, inner));
            }
        }
    }
    Ok(found)
}
