//! A field of a value by its name (`x.y`, `x["y"]`) and an item of a list by its position
//! (`x[0]`). The type of the value decides.

use super::super::date::Part;
use super::super::eval::Value;
use super::date::part;
use super::{type_name, unavailable};

/// The field `name` of `value`. On an object it is its entry, the exact name before one that
/// differs in case only. Other values have `length` and the parts of a date.
pub fn field(value: Value, name: &str) -> Result<Value, String> {
    match value {
        Value::Null => Ok(Value::Null),
        Value::Object(mut entries) => {
            let at = entries.iter().position(|(key, _)| key == name).or_else(|| {
                let wanted = name.to_lowercase();
                entries
                    .iter()
                    .position(|(key, _)| key.to_lowercase() == wanted)
            });
            Ok(at.map_or(Value::Null, |at| entries.swap_remove(at).1))
        }
        other if name == "length" => length(&other),
        other => match Part::from_name(name) {
            Some(wanted) => part(&other, wanted),
            None => Err(format!("unknown field `{name}`")),
        },
    }
}

/// `value[key]`: a text is the name of a field, a number the position of an item of a list, from 0.
/// A position that is not there, and a key that is no position, give no value.
pub fn item(value: Value, key: Value) -> Result<Value, String> {
    match (value, key) {
        (Value::Null, _) | (_, Value::Null) => Ok(Value::Null),
        (value, Value::Text(name)) => field(value, &name),
        (Value::List(mut items), Value::Number(n))
            if n >= 0.0 && n.fract() == 0.0 && n < items.len() as f64 =>
        {
            Ok(items.swap_remove(n as usize))
        }
        (Value::List(_), _) => Ok(Value::Null),
        (other, key) => Err(format!(
            "`[…]` with a {} is not available on a {}",
            type_name(&key),
            type_name(&other)
        )),
    }
}

/// `.length`: the characters of a text, the items of a list.
fn length(value: &Value) -> Result<Value, String> {
    match value {
        Value::Text(s) => Ok(Value::Number(s.chars().count() as f64)),
        Value::List(items) => Ok(Value::Number(items.len() as f64)),
        other => Err(unavailable("length", other)),
    }
}
