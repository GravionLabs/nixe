//! What the rows of a table are sorted and grouped by.

use super::arrange::{Direction, SortKey};
use super::cell::shown_name;
use super::eval::{self, Context};
use super::formula::Formulas;
use super::functions;
use super::{source_of, Source};

/// Most size of the formula values all rows are sorted and grouped by.
pub(super) const MAX_FORMULA_KEYS: usize = 10_000_000;

/// What the rows are sorted or grouped by.
pub(super) struct Key {
    pub(super) source: Source,
    /// The property id as written.
    pub(super) id: String,
    pub(super) direction: Direction,
    /// A formula that fails for a note is an error of the query, so that its row is never silently
    /// moved or cut. False for a sort by a click: such rows come last and show their error.
    pub(super) strict: bool,
}

impl Key {
    /// `None`, and the part is named in `unsupported`, for a property that is not supported yet.
    pub(super) fn new(
        key: &SortKey,
        place: &str,
        strict: bool,
        formulas: &Formulas,
        unsupported: &mut Vec<String>,
    ) -> Result<Option<Key>, String> {
        let Some(source) = source_of(&key.property) else {
            unsupported.push(format!("{place} {}", key.property));
            return Ok(None);
        };
        if let (Source::Formula(name), true) = (&source, strict) {
            formulas
                .index(name)
                .and_then(|i| formulas.get(i).map(|_| ()).map_err(str::to_string))
                .map_err(|e| format!("Invalid {place}: {e} in `{}`.", key.property))?;
        }
        Ok(Some(Key {
            source,
            id: key.property.clone(),
            direction: key.direction,
            strict,
        }))
    }

    /// The value of the note; `room` is what is left of `MAX_FORMULA_KEYS`.
    pub(super) fn value(
        &self,
        context: &Context,
        place: &str,
        room: &mut usize,
    ) -> Result<eval::Value, String> {
        Ok(match &self.source {
            Source::FileName => eval::Value::Text(shown_name(context.note)),
            Source::File(field) => context.field(*field),
            Source::Note(name) => context
                .property(name)
                .map_or(eval::Value::Null, eval::property_value),
            Source::Formula(name) => match context.formula(name) {
                Ok(value) => match room.checked_sub(functions::size(&value)?) {
                    Some(left) => {
                        *room = left;
                        value
                    }
                    // A sort by a click never takes the table away.
                    None if !self.strict => eval::Value::Null,
                    None => return Err("The values to sort and group by are too large.".into()),
                },
                Err(e) if self.strict => {
                    return Err(format!(
                        "Error in {place}: {e} in `{}` for the note `{}`.",
                        self.id, context.note.path
                    ))
                }
                Err(_) => eval::Value::Null,
            },
        })
    }
}
