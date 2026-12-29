//! The functions of a text.

use super::super::eval::Value;
use super::{
    bounded, list_of, name_of, range, too_large, type_name, unavailable, whole, Method, MAX_SIZE,
};

pub(super) fn string_method(
    receiver: Value,
    method: Method,
    args: &[Value],
) -> Result<Value, String> {
    let text = match receiver {
        Value::Null => return Ok(Value::Null),
        Value::Text(s) => s,
        other => return Err(unavailable(name_of(method), &other)),
    };
    // `slice` and `split` may leave out their last argument.
    let needed = match method {
        Method::Slice | Method::Split => &args[..args.len().min(1)],
        _ => args,
    };
    if needed.contains(&Value::Null) {
        return Ok(Value::Null);
    }
    let texts = || -> Result<Vec<&str>, String> {
        needed
            .iter()
            .map(|arg| match arg {
                Value::Text(s) => Ok(s.as_str()),
                other => Err(format!(
                    "`{}` takes a text, found a {}",
                    name_of(method),
                    type_name(other)
                )),
            })
            .collect()
    };
    let first = || texts().map(|t| t.first().copied().unwrap_or_default());
    let result = match method {
        Method::Contains => Value::Bool(text.contains(first()?)),
        Method::ContainsAll => Value::Bool(texts()?.iter().all(|t| text.contains(t))),
        Method::ContainsAny => Value::Bool(texts()?.iter().any(|t| text.contains(t))),
        Method::StartsWith => Value::Bool(text.starts_with(first()?)),
        Method::EndsWith => Value::Bool(text.ends_with(first()?)),
        Method::Lower => Value::Text(text.to_lowercase()),
        Method::Title => Value::Text(title(&text)),
        Method::Trim => Value::Text(text.trim().to_string()),
        Method::Reverse => Value::Text(text.chars().rev().collect()),
        Method::Replace => {
            let texts = texts()?;
            let [from, to] = texts[..] else {
                return Ok(Value::Null);
            };
            // Checked before the text is built.
            let found = text.matches(from).count();
            let grown = found.saturating_mul(to.len().saturating_sub(from.len()));
            if text.len().saturating_add(grown) > MAX_SIZE {
                return Err(too_large());
            }
            Value::Text(text.replace(from, to))
        }
        Method::Repeat => {
            let count = match args.first() {
                Some(value) => whole(method, value)?,
                None => 0.0,
            };
            if count < 0.0 {
                return Err("`repeat` takes a count of 0 or more".into());
            }
            if text.is_empty() {
                Value::Text(text)
            } else if count * text.len() as f64 > MAX_SIZE as f64 {
                return Err(too_large());
            } else {
                Value::Text(text.repeat(count as usize))
            }
        }
        Method::Slice => {
            let (start, end) = range(method, args, text.chars().count())?;
            Value::Text(text.chars().skip(start).take(end - start).collect())
        }
        Method::Split => {
            let separator = first()?;
            let limit = split_limit(args.get(1).unwrap_or(&Value::Null))?;
            let part = |s: &str| Ok(Value::Text(s.to_string()));
            return if separator.is_empty() {
                // Every character on its own.
                list_of(
                    text.chars()
                        .take(limit)
                        .map(|c| Ok(Value::Text(c.to_string()))),
                )
            } else {
                list_of(text.split(separator).take(limit).map(part))
            };
        }
        _ => Value::Null,
    };
    bounded(result)
}

/// The most parts `split` gives; without a value all of them.
pub(super) fn split_limit(value: &Value) -> Result<usize, String> {
    let limit = match value {
        Value::Null => f64::INFINITY,
        value => whole(Method::Split, value)?,
    };
    if limit < 0.0 {
        return Err("`split` takes a limit of 0 or more".into());
    }
    // A float beyond the range becomes the largest number.
    Ok(limit as usize)
}

/// Every word with a capital first letter and the rest in lower case.
fn title(text: &str) -> String {
    let mut start = true;
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if start {
            out.extend(c.to_uppercase());
        } else {
            out.extend(c.to_lowercase());
        }
        start = c.is_whitespace();
    }
    out
}
