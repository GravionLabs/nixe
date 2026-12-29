//! The functions of the expression language (<https://obsidian.md/help/bases/functions>), which
//! follow JavaScript. A function of a missing value, or with a missing argument, has no value; a
//! value of a type the function does not take is an error.

mod access;
mod date;
mod global;
mod html;
mod image;
mod list;
mod number;
pub mod pattern;
mod table;
mod text;

use super::eval::Value;
use crate::moment::Now;
pub use access::{field, item};
use date::date_method;
pub use global::{global, link};
pub use image::image;
use list::list_method;
pub use list::{ascending, identity};
use number::number_method;
use table::name_of;
pub use table::{Global, Method};
use text::string_method;

/// Most bytes of text plus items a function or an operator may build.
pub const MAX_SIZE: usize = 100_000;
/// Most lists and mappings inside each other.
const MAX_NESTING: usize = 50;
/// The size of a date: `YYYY-MM-DD hh:mm:ss`.
const DATE_SIZE: usize = 19;

pub fn too_large() -> String {
    "the value is too large".into()
}

/// The size of a value: bytes of text plus items; an error when it is nested too deeply.
pub fn size(value: &Value) -> Result<usize, String> {
    nested_size(value, 0)
}

fn nested_size(value: &Value, depth: usize) -> Result<usize, String> {
    if depth > MAX_NESTING {
        return Err(too_large());
    }
    Ok(match value {
        Value::Text(s) | Value::Html(s) | Value::Icon(s) => s.len(),
        // The source and what it names.
        Value::Image(image) => image.source.len() + image.text().len(),
        Value::List(items) => items.iter().try_fold(0, |sum, item| {
            Ok::<_, String>(sum + 1 + nested_size(item, depth + 1)?)
        })?,
        Value::Object(entries) => entries.iter().try_fold(0, |sum, (key, item)| {
            Ok::<_, String>(sum + key.len() + nested_size(item, depth + 1)?)
        })?,
        Value::Link(link) => link.target.len() + link.display.as_ref().map_or(0, String::len),
        // As long as their texts, which a list or a table repeats.
        Value::Date(_) => DATE_SIZE,
        Value::Duration(duration) => duration.text().len(),
        Value::Null | Value::Bool(_) | Value::Number(_) => 1,
    })
}

/// `value`, unless it grew too large: formulas that use each other could fill the memory.
pub fn bounded(value: Value) -> Result<Value, String> {
    if size(&value)? > MAX_SIZE {
        return Err(too_large());
    }
    Ok(value)
}

/// The list of `items`; it stops as soon as it grows too large.
pub fn list_of(items: impl Iterator<Item = Result<Value, String>>) -> Result<Value, String> {
    let mut list = Vec::new();
    let mut total = 0;
    for item in items {
        let item = item?;
        total += 1 + nested_size(&item, 1)?;
        if total > MAX_SIZE {
            return Err(too_large());
        }
        list.push(item);
    }
    Ok(Value::List(list))
}

/// The name of the type of a value, as `isType` takes it.
fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::Text(_) => "string",
        Value::Date(_) => "date",
        Value::Duration(_) => "duration",
        Value::List(_) => "list",
        Value::Object(_) => "object",
        Value::Link(_) => "link",
        Value::Html(_) => "html",
        Value::Image(_) => "image",
        Value::Icon(_) => "icon",
    }
}

pub fn unavailable(name: &str, value: &Value) -> String {
    format!("`{name}` is not available on a {}", type_name(value))
}

fn takes_a_text(name: &str, found: &Value) -> String {
    format!("`{name}` takes a text, found a {}", type_name(found))
}

/// The text of a value; empty for no value.
pub fn text_of(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::Bool(b) => b.to_string(),
        // Without the sign of a negative zero.
        Value::Number(n) => (n + 0.0).to_string(),
        // HTML is its source, an icon its name.
        Value::Text(s) | Value::Html(s) | Value::Icon(s) => s.clone(),
        Value::Image(image) => image.text().to_string(),
        Value::Date(date) => date.text().unwrap_or_default(),
        Value::Duration(duration) => duration.text(),
        Value::List(items) => items.iter().map(text_of).collect::<Vec<_>>().join(", "),
        Value::Object(entries) => entries
            .iter()
            .map(|(key, value)| format!("{key}: {}", text_of(value)))
            .collect::<Vec<_>>()
            .join(", "),
        Value::Link(link) => link.written(),
    }
}

/// `receiver.method(args)`; the parser checked the number of arguments.
pub fn method(receiver: Value, method: Method, args: &[Value], now: Now) -> Result<Value, String> {
    match method {
        Method::IsTruthy => Ok(Value::Bool(receiver.is_true())),
        Method::ToString => bounded(Value::Text(text_of(&receiver))),
        Method::IsType => match args.first() {
            Some(Value::Text(wanted)) => Ok(Value::Bool(type_name(&receiver) == wanted)),
            Some(Value::Null) | None => Ok(Value::Null),
            Some(other) => Err(format!(
                "`isType` takes a text, found a {}",
                type_name(other)
            )),
        },
        Method::IsEmpty => match receiver {
            Value::Null => Ok(Value::Bool(true)),
            Value::Text(s) => Ok(Value::Bool(s.is_empty())),
            Value::Number(_) | Value::Date(_) => Ok(Value::Bool(false)),
            Value::List(items) => Ok(Value::Bool(items.is_empty())),
            Value::Object(entries) => Ok(Value::Bool(entries.is_empty())),
            other => Err(unavailable("isEmpty", &other)),
        },
        Method::Keys | Method::Values => match receiver {
            Value::Null => Ok(Value::Null),
            Value::Object(entries) => {
                let keys = method == Method::Keys;
                list_of(
                    entries
                        .into_iter()
                        .map(|(key, value)| Ok(if keys { Value::Text(key) } else { value })),
                )
            }
            other => Err(unavailable(name_of(method), &other)),
        },
        Method::Abs | Method::Ceil | Method::Floor | Method::Round | Method::ToFixed => {
            number_method(receiver, method, args)
        }
        Method::Contains
        | Method::ContainsAll
        | Method::ContainsAny
        | Method::StartsWith
        | Method::EndsWith
        | Method::Lower
        | Method::Title
        | Method::Trim
        | Method::Replace
        | Method::Slice
        | Method::Split
        | Method::Repeat
        | Method::Reverse => match receiver {
            Value::List(items) => list_method(items, method, args),
            other => string_method(other, method, args),
        },
        Method::Join
        | Method::Flat
        | Method::Unique
        | Method::Sort
        | Method::Mean
        | Method::Sum
        | Method::Min
        | Method::Max
        | Method::Median
        | Method::Stddev
        | Method::Earliest
        | Method::Latest => match receiver {
            Value::Null => Ok(Value::Null),
            Value::List(items) => list_method(items, method, args),
            other => Err(unavailable(name_of(method), &other)),
        },
        Method::Format | Method::Date | Method::Time | Method::Relative => {
            date_method(receiver, method, args, now)
        }
    }
}

/// The start and end of `slice` in a value of `length` parts; a negative position counts from the
/// end, and the end is never before the start.
fn range(method: Method, args: &[Value], length: usize) -> Result<(usize, usize), String> {
    let position = |value: &Value| -> Result<usize, String> {
        let n = whole(method, value)?;
        let n = if n < 0.0 { length as f64 + n } else { n };
        Ok(n.clamp(0.0, length as f64) as usize)
    };
    let start = args.first().map_or(Ok(0), position)?;
    let end = args
        .get(1)
        .filter(|a| **a != Value::Null)
        .map_or(Ok(length), position)?;
    Ok((start, end.max(start)))
}

/// An argument that has to be a whole number; a fraction is cut off.
fn whole(method: Method, value: &Value) -> Result<f64, String> {
    match value {
        Value::Number(n) => Ok(n.trunc()),
        other => Err(format!(
            "`{}` takes a number, found a {}",
            name_of(method),
            type_name(other)
        )),
    }
}
