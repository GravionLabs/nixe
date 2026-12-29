//! `image(x)`: the image a path, a link or a web address names, by the rules of the covers.

use super::super::cards::named_image;
use super::super::eval::{Image, Value};
use super::{bounded, type_name};
use crate::vault::resolve::Resolver;

/// `image(x)`, seen from the note at `note`.
pub fn image(args: Vec<Value>, note: &str, resolver: &Resolver) -> Result<Value, String> {
    let value = args.into_iter().next().unwrap_or(Value::Null);
    let source = match &value {
        Value::Null => return Ok(Value::Null),
        Value::Image(_) => return Ok(value),
        Value::Text(text) => text.clone(),
        Value::Link(link) => link.written(),
        other => {
            return Err(format!(
                "`image` takes a text or a link, found a {}",
                type_name(other)
            ))
        }
    };
    let found = named_image(&value, note, resolver);
    bounded(Value::Image(Image { source, found }))
}
