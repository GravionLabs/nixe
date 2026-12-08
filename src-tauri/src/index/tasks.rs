//! The tasks of the vault (`- [ ]` lines), filtered by folder, tag and text.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::health::in_folder;
use super::read::path_pattern;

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
