//! The fields and functions of a date.

use super::super::date::Part;
use super::super::eval::Value;
use super::{bounded, name_of, type_name, unavailable, Method};
use crate::moment::Now;

/// Most bytes of the format of a date; reading it takes quadratic time.
const MAX_FORMAT: usize = 1_000;

/// `.year`, `.month`, …: a field of a date.
pub fn part(value: &Value, part: Part) -> Result<Value, String> {
    match value {
        Value::Null => Ok(Value::Null),
        Value::Date(date) => Ok(date.part(part).map_or(Value::Null, Value::Number)),
        other => Err(unavailable(part.name(), other)),
    }
}

pub(super) fn date_method(
    receiver: Value,
    method: Method,
    args: &[Value],
    now: Now,
) -> Result<Value, String> {
    let date = match receiver {
        Value::Null => return Ok(Value::Null),
        Value::Date(date) => date,
        other => return Err(unavailable(name_of(method), &other)),
    };
    let text = |text: Option<String>| text.map_or(Value::Null, Value::Text);
    bounded(match method {
        Method::Date => date.day().map_or(Value::Null, Value::Date),
        Method::Time => text(date.time()),
        Method::Relative => Value::Text(date.relative(now.millis)),
        _ => match args.first() {
            None | Some(Value::Null) => Value::Null,
            Some(Value::Text(format)) if format.len() > MAX_FORMAT => {
                return Err("the format is too long".into())
            }
            Some(Value::Text(format)) => text(date.format(format, now.locale)),
            Some(other) => {
                return Err(format!(
                    "`format` takes a text, found a {}",
                    type_name(other)
                ))
            }
        },
    })
}
