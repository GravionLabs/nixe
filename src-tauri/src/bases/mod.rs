//! Bases: a `.base` file shows the files of the vault as a table, as cards (`cards`), as a list
//! (`list`) or as a board (`kanban`). The file is parsed (`parse`) and its view answered from the vault index; the frontend only renders it.
//! The rows are the files (notes and others; hidden files are none) that match the filters
//! (`filter`, `expr`, `eval`, `functions`) of base and view. The `formulas` (`formula`) are columns
//! and values; dates and durations are in `date`, regular expressions in `regex`, the clock comes with
//! the query. `query` answers a
//! view: `key` and `arrange` sort and group, `cell` builds the cells of the types in `result`, `summary` what
//! stands below the columns.

mod arrange;
mod cards;
mod cell;
mod date;
mod error;
mod eval;
mod expr;
mod filter;
mod formula;
mod functions;
mod kanban;
mod key;
mod list;
mod parse;
mod query;
mod regex;
mod result;
mod summary;

pub use arrange::SortKey;
pub use cards::{BaseCards, BaseCover};
use cell::shown_name;
pub use error::Error;
use expr::Field;
pub use kanban::BaseKanban;
pub use list::BaseList;
use parse::{Base, View};
pub use query::query;
pub use result::*;

/// The view types that can be shown.
const TABLE: &str = "table";
const CARDS: &str = "cards";
const LIST: &str = "list";
const KANBAN: &str = "kanban";
/// The property id of the column with the name of the note.
const FILE_NAME: &str = "file.name";

/// What a column shows.
#[derive(PartialEq)]
enum Source {
    /// The name of the note without its extension.
    FileName,
    /// Any other `file.` field.
    File(Field),
    /// A note property, by name.
    Note(String),
    /// A formula of the base, by name.
    Formula(String),
}

impl Source {
    /// The name of the note property shown, which can be written back.
    fn property(&self) -> Option<String> {
        match self {
            Source::Note(name) => Some(name.clone()),
            _ => None,
        }
    }
}

/// `["x"]` or `['x']` after a prefix of a property id.
fn bracketed<'a>(id: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = id
        .strip_prefix(prefix)?
        .strip_prefix('[')?
        .strip_suffix(']')?;
    ['"', '\'']
        .iter()
        .find_map(|&q| rest.strip_prefix(q).and_then(|name| name.strip_suffix(q)))
}

/// `file.x`, `formula.x`, `formula["x"]`, `note.x`, `note["x"]` or a bare `x`; `None` for what is
/// not supported yet.
fn source_of(id: &str) -> Option<Source> {
    if id == FILE_NAME {
        return Some(Source::FileName);
    }
    if let Some(field) = id.strip_prefix("file.") {
        return Field::from_name(field).map(Source::File);
    }
    if let Some(name) = bracketed(id, "formula").or_else(|| id.strip_prefix("formula.")) {
        return Some(Source::Formula(name.to_string()));
    }
    let name = bracketed(id, "note")
        .or_else(|| id.strip_prefix("note."))
        .unwrap_or(id);
    Some(Source::Note(name.to_string()))
}

/// The view at `index` of `views`, else the first table view; the error is the message the tab
/// shows.
fn pick(base: &Base, index: Option<usize>) -> Result<&View, String> {
    let view = match index {
        Some(index) => base
            .views
            .get(index)
            .ok_or("The base no longer has this view.")?,
        None => base
            .views
            .iter()
            .find(|v| v.kind == TABLE)
            .or_else(|| base.views.first())
            .ok_or("The base defines no view.")?,
    };
    if ![TABLE, CARDS, LIST, KANBAN].contains(&view.kind.as_str()) {
        return Err(format!(
            "Views of type \"{}\" are not supported yet; only \"table\", \"cards\", \"list\" and \"kanban\" are.",
            view.kind
        ));
    }
    Ok(view)
}

/// All views of the base `source`, in the order of the file.
pub fn views(source: &str) -> Result<Vec<BaseView>, Error> {
    Ok(parse::parse(source)?
        .views
        .into_iter()
        .map(|view| BaseView {
            name: view.name,
            kind: view.kind,
        })
        .collect())
}

fn label(base: &Base, id: &str, source: &Source) -> String {
    let (plain, prefixed) = match source {
        Source::FileName | Source::File(_) => (id, None),
        // `properties` may name a note property with or without the `note.` prefix.
        Source::Note(name) => (name.as_str(), Some(format!("note.{name}"))),
        Source::Formula(name) => (name.as_str(), Some(format!("formula.{name}"))),
    };
    // A formula and a note property of one name have display names of their own.
    let bare = (!matches!(source, Source::Formula(_))).then_some(plain);
    let shown = [Some(id), bare, prefixed.as_deref()]
        .into_iter()
        .flatten()
        .find_map(|key| base.display_names.get(key))
        .cloned();
    shown.unwrap_or_else(|| plain.to_string())
}

#[cfg(test)]
mod tests;
