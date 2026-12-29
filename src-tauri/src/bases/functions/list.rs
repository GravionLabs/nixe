//! The functions of a list, and what tells two of its items apart or orders them.

use std::cmp::Ordering;
use std::collections::HashSet;

use super::super::eval::{equal, order, Value};
use super::super::summary::Summary;
use super::{
    bounded, list_of, name_of, range, text_of, too_large, type_name, unavailable, Method, MAX_SIZE,
};

/// The functions of a list; `method` is one of them.
pub(super) fn list_method(
    mut items: Vec<Value>,
    method: Method,
    args: &[Value],
) -> Result<Value, String> {
    // `slice` may leave out its last argument.
    let needed = match method {
        Method::Slice => &args[..args.len().min(1)],
        _ => args,
    };
    if needed.contains(&Value::Null) {
        return Ok(Value::Null);
    }
    let has = |wanted: &Value| items.iter().any(|item| equal(item, wanted));
    let result = match method {
        Method::Contains | Method::ContainsAll => Value::Bool(args.iter().all(has)),
        Method::ContainsAny => Value::Bool(args.iter().any(has)),
        Method::Join => {
            let separator = match args.first() {
                Some(Value::Text(s)) => s,
                Some(other) => {
                    return Err(format!("`join` takes a text, found a {}", type_name(other)))
                }
                None => return Ok(Value::Null),
            };
            // Checked while the text is built.
            let mut text = String::new();
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    text.push_str(separator);
                }
                text.push_str(&text_of(item));
                if text.len() > MAX_SIZE {
                    return Err(too_large());
                }
            }
            Value::Text(text)
        }
        // One level, as in JavaScript.
        Method::Flat => {
            return list_of(
                items
                    .into_iter()
                    .flat_map(|item| match item {
                        Value::List(inner) => inner,
                        other => vec![other],
                    })
                    .map(Ok),
            )
        }
        Method::Unique => {
            let mut seen = HashSet::new();
            items.retain(|item| seen.insert(identity(item)));
            Value::List(items)
        }
        Method::Sort => {
            items.sort_by(super::super::arrange::ascending);
            Value::List(items)
        }
        Method::Reverse => {
            items.reverse();
            Value::List(items)
        }
        Method::Slice => {
            let (start, end) = range(method, args, items.len())?;
            Value::List(items.drain(start..end).collect())
        }
        _ => {
            let Some(summary) = summary_of(method) else {
                return Err(unavailable(name_of(method), &Value::List(items)));
            };
            let items: Vec<&Value> = items.iter().collect();
            summary.of(&items).unwrap_or(Value::Null)
        }
    };
    bounded(result)
}

/// The built-in summary a function of a list stands for.
fn summary_of(method: Method) -> Option<Summary> {
    Some(match method {
        Method::Mean => Summary::Average,
        Method::Sum => Summary::Sum,
        Method::Min => Summary::Min,
        Method::Max => Summary::Max,
        Method::Median => Summary::Median,
        Method::Stddev => Summary::Stddev,
        Method::Earliest => Summary::Earliest,
        Method::Latest => Summary::Latest,
        _ => return None,
    })
}

/// What two items that are the same have in common: `unique` keeps the first of them.
pub fn identity(value: &Value) -> String {
    match value {
        Value::Date(date) => format!("date {}", date.millis),
        Value::Duration(duration) => format!("duration {}", duration.total()),
        Value::Link(link) => match &link.path {
            Some(path) => format!("file {path:?}"),
            None => format!("link {:?}", link.target.to_lowercase()),
        },
        Value::List(items) => {
            let items: Vec<String> = items.iter().map(identity).collect();
            format!("list [{}]", items.join(","))
        }
        Value::Number(n) => format!("number {}", n + 0.0),
        // HTML is the same as the text of its source.
        Value::Text(s) | Value::Html(s) => format!("text {s:?}"),
        // Images are the same when they name the same.
        Value::Image(image) => format!("image {:?}", image.text()),
        Value::Icon(name) => format!("icon {name:?}"),
        other => format!("{other:?}"),
    }
}

/// The order of `sort`: smallest first. Different types are grouped (booleans, numbers, dates,
/// durations, texts, HTML, images and icons, links, the rest, missing values); what has no order keeps its place.
pub fn ascending(a: &Value, b: &Value) -> Ordering {
    let rank = |value: &Value| match value {
        Value::Bool(_) => 0,
        Value::Number(_) => 1,
        Value::Date(_) => 2,
        Value::Duration(_) => 3,
        Value::Text(_) | Value::Html(_) | Value::Image(_) | Value::Icon(_) => 4,
        Value::Link(_) => 5,
        Value::List(_) | Value::Object(_) => 6,
        Value::Null => 7,
    };
    rank(a).cmp(&rank(b)).then_with(|| match (a, b) {
        (Value::Bool(a), Value::Bool(b)) => a.cmp(b),
        (Value::Number(a), Value::Number(b)) => a.total_cmp(b),
        (Value::Duration(a), Value::Duration(b)) => a.total().total_cmp(&b.total()),
        (Value::Link(a), Value::Link(b)) => a.text().cmp(b.text()),
        _ => order(a, b).unwrap_or(Ordering::Equal),
    })
}
