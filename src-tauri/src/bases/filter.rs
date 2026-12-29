//! The `filters` of a base or of a view: an expression, or a mapping with one of `and`, `or` and
//! `not` over a list of filters.

use serde_yaml_ng::Value;

use super::eval::Filter;
use super::expr;
use super::formula::Formulas;

/// Most nested groups.
const MAX_DEPTH: usize = 50;

/// Compiles the filters at `place` (`filters`, `view filters`); `None` when there are none. The
/// error names the place and the expression, it is the message the tab shows. A filter must not
/// refer to a formula that cannot be evaluated.
pub fn compile(
    value: Option<&Value>,
    place: &str,
    formulas: &Formulas,
) -> Result<Option<Filter>, String> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(None),
        Some(Value::Mapping(map)) if map.is_empty() => Ok(None),
        Some(Value::Sequence(list)) if list.is_empty() => Ok(None),
        Some(value) => filter(value, place, &mut 0, 0, formulas)
            .map(Some)
            .map_err(|e| format!("Invalid {place}: {e}")),
    }
}

/// `expressions` counts those compiled before `value`: with the place, it tells apart the calls of
/// `random()` of entries that have the same text.
fn filter(
    value: &Value,
    place: &str,
    expressions: &mut usize,
    depth: usize,
    formulas: &Formulas,
) -> Result<Filter, String> {
    if depth > MAX_DEPTH {
        return Err("the groups are nested too deeply.".into());
    }
    match value {
        Value::String(source) => {
            *expressions += 1;
            expr::parse(source, (place, *expressions), &formulas.patterns)
                .and_then(|expr| {
                    formulas.check(&expr)?;
                    Ok(Filter::Expr(expr, source.clone()))
                })
                .map_err(|e| format!("{e} in `{source}`."))
        }
        Value::Mapping(map) if map.len() == 1 => {
            let (key, entries) = map.iter().next().ok_or("an empty group.")?;
            let group: fn(Vec<Filter>) -> Filter = match key.as_str() {
                Some("and") => Filter::And,
                Some("or") => Filter::Or,
                Some("not") => Filter::Not,
                _ => {
                    return Err(format!(
                        "unknown key `{}`; use `and`, `or` or `not`.",
                        written(key)
                    ))
                }
            };
            let entries = match entries {
                Value::Null => &[],
                Value::Sequence(list) => list.as_slice(),
                other => {
                    return Err(format!(
                        "`{}` needs a list, found `{}`.",
                        written(key),
                        written(other)
                    ))
                }
            };
            entries
                .iter()
                .map(|entry| filter(entry, place, expressions, depth + 1, formulas))
                .collect::<Result<_, _>>()
                .map(group)
        }
        other => Err(format!(
            "expected an expression or one of `and`, `or`, `not`, found `{}`.",
            written(other)
        )),
    }
}

/// A YAML value on one line, for a message.
fn written(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => serde_yaml_ng::to_string(other)
            .unwrap_or_default()
            .trim()
            .replace('\n', " "),
    }
}
