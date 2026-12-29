//! `html(text)` and `escapeHTML(text)`. The core only marks a text as HTML: what of it may show is
//! decided where the frontend puts it into the page.

use super::super::eval::Value;
use super::{bounded, takes_a_text, too_large, MAX_SIZE};

/// `html(text)`: the text as HTML.
pub(super) fn html(value: Value) -> Result<Value, String> {
    match value {
        Value::Null => Ok(Value::Null),
        Value::Text(source) => bounded(Value::Html(source)),
        other => Err(takes_a_text("html", &other)),
    }
}

/// `escapeHTML(text)`: the text with every character that means something in HTML as an entity.
pub(super) fn escape_html(value: Value) -> Result<Value, String> {
    let text = match value {
        Value::Null => return Ok(Value::Null),
        Value::Text(text) => text,
        other => return Err(takes_a_text("escapeHTML", &other)),
    };
    // Escaping never makes a text shorter: a property that is too large is not copied first.
    if text.len() > MAX_SIZE {
        return Err(too_large());
    }
    let mut escaped = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            other => escaped.push(other),
        }
    }
    bounded(Value::Text(escaped))
}
