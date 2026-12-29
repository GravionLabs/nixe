//! The global functions, which have no receiver.

use super::super::date::{Date, Duration};
use super::super::eval::{bare_target, Link, Value};
use super::super::formula::clip;
use super::html::{escape_html, html};
use super::{bounded, list_of, text_of, type_name, unavailable, Global};
use crate::{moment::Now, vault::resolve::Resolver};

/// The schemes of a link to something outside the vault.
const URL_SCHEMES: &[&str] = &["http://", "https://", "mailto:", "tel:"];

/// The global functions but `if`, `link` and `random`, which need more than their values.
pub fn global(function: Global, args: Vec<Value>, now: Now) -> Result<Value, String> {
    let mut args = args.into_iter();
    match function {
        Global::List => match args.next().unwrap_or(Value::Null) {
            list @ Value::List(_) => Ok(list),
            Value::Null => Ok(Value::List(Vec::new())),
            other => list_of(std::iter::once(Ok(other))),
        },
        Global::Number => number(args.next().unwrap_or(Value::Null)),
        Global::Date => date(args.next().unwrap_or(Value::Null)),
        Global::Duration => duration(args.next().unwrap_or(Value::Null)),
        Global::Icon => icon(args.next().unwrap_or(Value::Null)),
        Global::Html => html(args.next().unwrap_or(Value::Null)),
        Global::EscapeHtml => escape_html(args.next().unwrap_or(Value::Null)),
        Global::Now => Ok(Date::at(now.millis).map_or(Value::Null, Value::Date)),
        Global::Today => Ok(Date::at(now.millis)
            .and_then(Date::day)
            .map_or(Value::Null, Value::Date)),
        Global::Min | Global::Max => {
            let (name, pick): (_, fn(f64, f64) -> f64) = if function == Global::Min {
                ("min", f64::min)
            } else {
                ("max", f64::max)
            };
            let mut numbers = Vec::new();
            for arg in args {
                match arg {
                    Value::Null => return Ok(Value::Null),
                    Value::Number(n) => numbers.push(n),
                    other => {
                        return Err(format!(
                            "`{name}` takes numbers, found a {}",
                            type_name(&other)
                        ))
                    }
                }
            }
            Ok(numbers
                .into_iter()
                .reduce(pick)
                .map_or(Value::Null, Value::Number))
        }
        Global::If | Global::Link | Global::Image | Global::Random => Ok(Value::Null),
    }
}

/// `icon(name)`: the icon of that name. The frontend knows which names there are.
fn icon(value: Value) -> Result<Value, String> {
    match value {
        Value::Null => Ok(Value::Null),
        Value::Text(name) => bounded(Value::Icon(name)),
        Value::Icon(_) => Ok(value),
        other => Err(format!(
            "`icon` takes a text, found a {}",
            type_name(&other)
        )),
    }
}

/// `date(x)`: a text is read, a date stays.
fn date(value: Value) -> Result<Value, String> {
    Ok(match value {
        Value::Null => Value::Null,
        Value::Date(date) => Value::Date(date),
        Value::Text(s) => match Date::parse(&s) {
            Some(date) => Value::Date(date),
            None => return Err(format!("`date` cannot read \"{}\"", clip(&s, 100))),
        },
        other => return Err(unavailable("date", &other)),
    })
}

/// `duration(x)`: a text is read, a duration stays.
fn duration(value: Value) -> Result<Value, String> {
    Ok(match value {
        Value::Null => Value::Null,
        Value::Duration(duration) => Value::Duration(duration),
        Value::Text(s) => match Duration::parse(&s) {
            Some(duration) => Value::Duration(duration),
            None => return Err(format!("`duration` cannot read \"{}\"", clip(&s, 100))),
        },
        other => return Err(unavailable("duration", &other)),
    })
}

/// `number(x)`: booleans are 1 and 0, a date and a duration are milliseconds, a text is read.
fn number(value: Value) -> Result<Value, String> {
    Ok(match value {
        Value::Null => Value::Null,
        Value::Bool(b) => Value::Number(f64::from(u8::from(b))),
        Value::Number(n) => Value::Number(n),
        Value::Date(date) => Value::Number(date.millis as f64),
        Value::Duration(duration) => Value::Number(duration.total()),
        Value::Text(s) => match s.trim().parse::<f64>() {
            Ok(n) if n.is_finite() => Value::Number(n),
            _ => return Err(format!("`number` cannot read \"{}\"", clip(&s, 100))),
        },
        other => return Err(unavailable("number", &other)),
    })
}

/// `link(path, display?)`: a link to a file of the vault or to a URL.
pub fn link(args: &[Value], resolver: &Resolver) -> Result<Value, String> {
    let display = match args.get(1) {
        None | Some(Value::Null) => None,
        Some(value) => Some(text_of(value)),
    };
    let target = match args.first() {
        None | Some(Value::Null) => return Ok(Value::Null),
        Some(Value::Text(s)) => bare_target(s).to_string(),
        Some(Value::Link(link)) => link.target.clone(),
        // The daily note of the date.
        Some(date @ Value::Date(_)) => text_of(date),
        Some(other) => return Err(unavailable("link", other)),
    };
    if target.is_empty() {
        return Ok(Value::Null);
    }
    let lower = target.to_lowercase();
    let url = URL_SCHEMES.iter().any(|scheme| lower.starts_with(scheme));
    let path = if url { None } else { resolver.resolve(&target) };
    bounded(Value::Link(Link {
        target,
        display,
        path,
        url,
        listed: false,
    }))
}
