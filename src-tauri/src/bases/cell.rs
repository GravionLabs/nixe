//! The cells of a table: the value of each column of a row, as the frontend shows it.

use serde_json::Value;

use super::eval::{self, Context};
use super::functions;
use super::result::BaseCell;
use super::summary::Values;
use super::Source;
use crate::index::read::NoteFile;

/// Most size of the values of all formula cells of one table.
pub(super) const MAX_FORMULA_CELLS: usize = 10_000_000;

fn typed(kind: &str, value: Value) -> BaseCell {
    BaseCell {
        kind: Some(kind.into()),
        value,
    }
}

/// What the `file.name` column shows: the name of a note without its extension, the whole name of
/// any other file, so that `Library.base` and `Library.md` can be told apart.
pub(super) fn shown_name(file: &NoteFile) -> String {
    if file.note {
        return file.title.clone();
    }
    let path = file.path.as_str();
    path.rsplit_once('/').map_or(path, |(_, name)| name).into()
}

/// `room` is what is left of `MAX_FORMULA_CELLS`. With `kept` the value of the cell is added to it,
/// for the summary of the column.
pub(super) fn cell(
    context: &Context,
    source: &Source,
    room: &mut usize,
    kept: Option<&mut Values>,
) -> BaseCell {
    let keep = |value: &dyn Fn() -> Result<eval::Value, String>| {
        if let Some(kept) = kept {
            kept.push(value());
        }
    };
    match source {
        Source::FileName => {
            let name = shown_name(context.note);
            keep(&|| Ok(eval::Value::Text(name.clone())));
            typed("text", Value::String(name))
        }
        Source::File(field) => {
            let value = context.field(*field);
            keep(&|| Ok(value.clone()));
            value_cell(value)
        }
        Source::Note(name) => {
            let property = context.property(name);
            keep(&|| Ok(property.map_or(eval::Value::Null, eval::property_value)));
            property.map_or_else(BaseCell::default, |p| typed(&p.kind, p.value.clone()))
        }
        // An error stays in its cell.
        Source::Formula(name) => {
            let value = formula_value(context, name, room);
            keep(&|| value.clone());
            value.map_or_else(BaseCell::error, value_cell)
        }
    }
}

/// The value of the formula `name`; an error once the formula cells of the table are too large.
fn formula_value(context: &Context, name: &str, room: &mut usize) -> Result<eval::Value, String> {
    let full = || "the formula values of the table are too large".to_string();
    if *room == 0 {
        return Err(full());
    }
    let value = context.formula(name)?;
    match room.checked_sub(functions::size(&value)?) {
        Some(left) => *room = left,
        None => {
            *room = 0;
            return Err(full());
        }
    }
    Ok(value)
}

/// The cell of the value of a `file.` field or of a formula.
pub(super) fn value_cell(value: eval::Value) -> BaseCell {
    match value {
        eval::Value::Null => BaseCell::default(),
        eval::Value::Bool(b) => typed("checkbox", b.into()),
        eval::Value::Number(n) => typed("number", plain(eval::Value::Number(n))),
        eval::Value::Text(s) => typed("text", s.into()),
        eval::Value::Html(source) => typed("html", source.into()),
        eval::Value::Icon(name) => typed("icon", name.into()),
        eval::Value::Image(image) => typed(
            "image",
            serde_json::json!({ "text": image.text(), "image": image.found }),
        ),
        eval::Value::Date(date) => date
            .text()
            .map_or_else(BaseCell::default, |date| typed("date", date.into())),
        eval::Value::Duration(duration) => typed("text", duration.text().into()),
        eval::Value::List(items) => typed(
            "list",
            items.into_iter().map(plain).collect::<Vec<_>>().into(),
        ),
        // `file.properties`, one `key: value` per item.
        eval::Value::Object(entries) => typed(
            "list",
            entries
                .into_iter()
                .map(|(key, value)| {
                    let text = match plain(value) {
                        Value::String(s) => s,
                        Value::Null => String::new(),
                        other => other.to_string(),
                    };
                    Value::String(format!("{key}: {text}"))
                })
                .collect::<Vec<_>>()
                .into(),
        ),
        eval::Value::Link(link) => typed(
            "link",
            serde_json::json!({
                "text": link.text(),
                "path": link.path,
                "url": link.url.then_some(&link.target),
            }),
        ),
    }
}

/// A value inside a list or a mapping as JSON.
fn plain(value: eval::Value) -> Value {
    match value {
        eval::Value::Null => Value::Null,
        eval::Value::Bool(b) => b.into(),
        // Whole numbers without a fraction, as they are written.
        eval::Value::Number(n) if n.fract() == 0.0 && n.abs() < 1e15 => (n as i64).into(),
        eval::Value::Number(n) => n.into(),
        eval::Value::Text(s) | eval::Value::Html(s) | eval::Value::Icon(s) => s.into(),
        eval::Value::Image(image) => image.text().into(),
        eval::Value::Date(date) => date.text().into(),
        eval::Value::Duration(duration) => duration.text().into(),
        eval::Value::List(items) => items.into_iter().map(plain).collect::<Vec<_>>().into(),
        eval::Value::Object(entries) => {
            Value::Object(entries.into_iter().map(|(k, v)| (k, plain(v))).collect())
        }
        eval::Value::Link(link) => link.text().into(),
    }
}
