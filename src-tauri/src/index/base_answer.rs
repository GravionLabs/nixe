//! The bases of a vault and one view of a base asked for by name: for the command line, and later
//! for MCP. `crate::bases` is the only evaluator; only `base_paths` reads the index and only
//! `read_base` reads a file.

use std::path::Path;

use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Value};

use super::read::is_hidden;
use crate::bases::{self, BaseCell, BaseResult, BaseView};
use crate::moment::Now;
use crate::vault::resolve::{refuse_outside, resolve_link};

const EXTENSION: &str = ".base";

/// A base as the list shows it: a broken one has its message and no view.
#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct ListedBase {
    pub path: String,
    pub views: Vec<BaseView>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct Column {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct Row {
    pub path: String,
    pub cells: Vec<Value>,
}

#[derive(Debug, Serialize)]
pub(crate) struct Group {
    pub value: Value,
    pub rows: usize,
}

#[derive(Debug, Serialize)]
pub(crate) struct Grouping {
    pub label: String,
    pub groups: Vec<Group>,
}

/// One view of a base with plain JSON values (`docs/cli.md`).
#[derive(Debug, Serialize)]
pub(crate) struct Answer {
    pub base: String,
    pub view: Option<String>,
    pub columns: Vec<Column>,
    pub total: usize,
    pub rows: Vec<Row>,
    pub grouping: Option<Grouping>,
    pub unsupported: Vec<String>,
}

/// Every base of the vault with its views, sorted by path.
pub(crate) fn list(conn: &Connection, root: &Path) -> Result<Vec<ListedBase>, String> {
    Ok(base_paths(conn)?
        .into_iter()
        .map(|path| {
            let views = read_base(root, &path)
                .and_then(|source| bases::views(&source).map_err(|e| e.to_string()));
            match views {
                Ok(views) => ListedBase {
                    path,
                    views,
                    error: None,
                },
                Err(error) => ListedBase {
                    path,
                    views: Vec::new(),
                    error: Some(error),
                },
            }
        })
        .collect())
}

/// The path of the base `file` names and the answer of its view `view` (default: the one the tab
/// starts with). `this` is the base itself, as in its tab.
pub(crate) fn answer(
    conn: &Connection,
    root: &Path,
    file: &str,
    view: Option<&str>,
    now: Now,
) -> Result<(String, BaseResult), String> {
    // Before the name is resolved: `resolve_link` drops a leading `/`.
    refuse_outside(file)?;
    let path =
        base_path(file, &base_paths(conn)?).ok_or_else(|| format!("Base not found: {file}"))?;
    let source = read_base(root, &path)?;
    let index = view
        .map(|wanted| {
            let views = bases::views(&source).map_err(|e| e.to_string())?;
            view_index(&views, wanted).ok_or_else(|| format!("View not found: {wanted} in {path}"))
        })
        .transpose()?;
    let result =
        bases::query(conn, &source, index, None, Some(&path), now).map_err(|e| e.to_string())?;
    Ok((path, result))
}

/// The paths of the bases in the index, without the hidden ones, sorted.
fn base_paths(conn: &Connection) -> Result<Vec<String>, String> {
    let paths = || -> rusqlite::Result<Vec<String>> {
        conn.prepare("SELECT path FROM files ORDER BY path")?
            .query_map([], |row| row.get(0))?
            .collect()
    };
    let mut paths = paths().map_err(|e| format!("index: {e}"))?;
    paths.retain(|path| is_base(path) && !is_hidden(path));
    Ok(paths)
}

/// The text of the base at the vault-relative `path`; the error names that path.
fn read_base(root: &Path, path: &str) -> Result<String, String> {
    let full = root.join(path);
    crate::fileops::read_file(root, &full)
        .map_err(|e| e.detail.replace(&full.display().to_string(), path))
}

fn is_base(path: &str) -> bool {
    path.to_lowercase().ends_with(EXTENSION)
}

/// The base of `paths` that `name` means: a vault-relative path or a unique name, with or without
/// `.base`, ignoring case.
fn base_path(name: &str, paths: &[String]) -> Option<String> {
    let name = name.strip_prefix("./").unwrap_or(name);
    let name = if is_base(name) {
        name.to_string()
    } else {
        format!("{name}{EXTENSION}")
    };
    // An exact path first: `resolve_link` cuts a name at `#`.
    if paths.contains(&name) {
        return Some(name);
    }
    resolve_link(&name, paths)
}

/// The view called `wanted`, first exactly, then ignoring case; then a view without a name as
/// `View <n>`, counted from 1.
fn view_index(views: &[BaseView], wanted: &str) -> Option<usize> {
    let folded = wanted.to_lowercase();
    views
        .iter()
        .position(|v| v.name.as_deref() == Some(wanted))
        .or_else(|| {
            views.iter().position(|v| {
                v.name
                    .as_ref()
                    .is_some_and(|name| name.to_lowercase() == folded)
            })
        })
        .or_else(|| {
            views
                .iter()
                .enumerate()
                .position(|(i, v)| v.name.is_none() && folded == view_label(None, i).to_lowercase())
        })
}

/// The name of the view at `index`, `View <n>` without one.
pub(crate) fn view_label(name: Option<&str>, index: usize) -> String {
    name.map_or_else(|| format!("View {}", index + 1), str::to_string)
}

/// A cell as plain JSON: a link is `{text, path, url}`, a failed formula `{error}`.
pub(crate) fn cell_json(cell: &BaseCell) -> Value {
    match cell.kind.as_deref() {
        Some("error") => json!({ "error": cell.value }),
        _ => cell.value.clone(),
    }
}

/// A cell as one field of a line, as the app shows it.
pub(crate) fn cell_text(cell: &BaseCell) -> String {
    let text = match cell.kind.as_deref() {
        Some("error") => format!("Error: {}", value_text(&cell.value)),
        Some("link") => value_text(&cell.value["text"]),
        _ => value_text(&cell.value),
    };
    one_line(&text)
}

fn value_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().map(value_text).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

/// `text` with every control character, such as a tab or a line break, as a space.
pub(crate) fn one_line(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

/// The answer of the base at `path` with plain values.
pub(crate) fn plain_answer(path: String, result: BaseResult) -> Answer {
    Answer {
        base: path,
        view: result.view,
        columns: result
            .columns
            .into_iter()
            .map(|c| Column {
                id: c.id,
                label: c.label,
            })
            .collect(),
        total: result.rows.len(),
        rows: result
            .rows
            .into_iter()
            .map(|row| Row {
                path: row.path,
                cells: row.cells.iter().map(cell_json).collect(),
            })
            .collect(),
        grouping: result.grouping.map(|grouping| Grouping {
            label: grouping.label,
            groups: grouping
                .groups
                .into_iter()
                .map(|group| Group {
                    value: cell_json(&group.value),
                    rows: group.rows,
                })
                .collect(),
        }),
        unsupported: result.unsupported,
    }
}

#[path = "base_answer_tests.rs"]
#[cfg(test)]
mod tests;
