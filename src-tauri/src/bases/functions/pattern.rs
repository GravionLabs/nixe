//! The functions that take a regular expression: `/a/.matches(text)`, and `replace` and `split` of a
//! text.

use super::super::eval::Value;
use super::super::regex::{Charge, Pattern};
use super::text::split_limit;
use super::{list_of, type_name, unavailable};

/// `pattern.matches(value)`.
pub fn matches(pattern: &Pattern, value: &Value, charge: Charge) -> Result<Value, String> {
    match value {
        Value::Null => Ok(Value::Null),
        Value::Text(text) => pattern.matches(text, charge).map(Value::Bool),
        other => Err(takes_a_text("matches", other)),
    }
}

/// `value.replace(pattern, to)`.
pub fn replace(
    value: &Value,
    pattern: &Pattern,
    to: &Value,
    charge: Charge,
) -> Result<Value, String> {
    match (value, to) {
        (Value::Null, _) | (Value::Text(_), Value::Null) => Ok(Value::Null),
        (Value::Text(text), Value::Text(to)) => pattern.replace(text, to, charge).map(Value::Text),
        (Value::Text(_), other) => Err(takes_a_text("replace", other)),
        (other, _) => Err(unavailable("replace", other)),
    }
}

/// `value.split(pattern, limit)`; `limit` has no value when it is left out.
pub fn split(
    value: &Value,
    pattern: &Pattern,
    limit: &Value,
    charge: Charge,
) -> Result<Value, String> {
    let text = match value {
        Value::Null => return Ok(Value::Null),
        Value::Text(text) => text,
        other => return Err(unavailable("split", other)),
    };
    let parts = pattern.split(text, split_limit(limit)?, charge)?;
    let part = |part: Option<&str>| part.map_or(Value::Null, |s| Value::Text(s.to_string()));
    list_of(parts.into_iter().map(|p| Ok(part(p))))
}

fn takes_a_text(name: &str, found: &Value) -> String {
    format!("`{name}` takes a text, found a {}", type_name(found))
}
