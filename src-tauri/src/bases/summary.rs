//! The summaries of a table: `summaries` of its view names one per property
//! (<https://obsidian.md/help/bases/syntax>, Summaries), computed over the values of the shown rows.
//! A name is built in, or a formula over `values` in `summaries` of the base.

use std::collections::HashSet;
use std::ops::Range;
use std::rc::Rc;

use serde_yaml_ng::Value as Yaml;

use super::arrange::is_missing;
use super::cell::value_cell;
use super::date::{Date, Duration};
use super::eval::Value;
use super::expr::{self, Expr};
use super::formula::clip;
use super::functions;
use super::parse::View;
use super::regex::Patterns;
use super::result::{BaseCell, BaseSummary};
use super::{source_of, Source};

/// Most size (`functions::size`) of the values a summary formula takes. A column has one per row,
/// so it is larger than the limit for the values of one note.
const MAX_VALUES: usize = 2_000_000;
/// Most characters of the message of a summary formula.
const MAX_MESSAGE: usize = 300;

/// A built-in summary.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Summary {
    Average,
    Min,
    Max,
    Sum,
    Median,
    Stddev,
    Range,
    Earliest,
    Latest,
    Checked,
    Unchecked,
    Empty,
    Filled,
    Unique,
}

const NAMES: [(&str, Summary); 14] = [
    ("Average", Summary::Average),
    ("Min", Summary::Min),
    ("Max", Summary::Max),
    ("Sum", Summary::Sum),
    ("Median", Summary::Median),
    ("Stddev", Summary::Stddev),
    ("Range", Summary::Range),
    ("Earliest", Summary::Earliest),
    ("Latest", Summary::Latest),
    ("Checked", Summary::Checked),
    ("Unchecked", Summary::Unchecked),
    ("Empty", Summary::Empty),
    ("Filled", Summary::Filled),
    ("Unique", Summary::Unique),
];

impl Summary {
    pub(super) fn from_name(name: &str) -> Option<Summary> {
        NAMES.iter().find(|(n, _)| *n == name).map(|(_, s)| *s)
    }

    /// The summary of `values`, one per row; `None` without a value that fits it.
    pub(super) fn of(self, values: &[&Value]) -> Option<Value> {
        let count = |n: usize| Some(Value::Number(n as f64));
        match self {
            Summary::Average => number(values, |n| Some(sum(n) / n.len() as f64)),
            Summary::Min => number(values, |n| n.iter().copied().reduce(f64::min)),
            Summary::Max => number(values, |n| n.iter().copied().reduce(f64::max)),
            Summary::Sum => number(values, |n| Some(sum(n))),
            Summary::Median => number(values, median),
            Summary::Stddev => number(values, stddev),
            // Numbers, else dates.
            Summary::Range => number(values, spread).or_else(|| {
                let (first, last) = (date(values, false)?, date(values, true)?);
                Some(Value::Duration(Duration::between(first, last)))
            }),
            Summary::Earliest => date(values, false).map(Value::Date),
            Summary::Latest => date(values, true).map(Value::Date),
            Summary::Checked => checked(values, true),
            Summary::Unchecked => checked(values, false),
            _ if values.is_empty() => None,
            Summary::Empty => count(values.iter().filter(|v| is_missing(v)).count()),
            Summary::Filled => count(values.iter().filter(|v| !is_missing(v)).count()),
            Summary::Unique => count(
                values
                    .iter()
                    .filter(|v| !is_missing(v))
                    .map(|v| functions::identity(v))
                    .collect::<HashSet<_>>()
                    .len(),
            ),
        }
    }
}

/// `value`, unless the formulas of the table have no room left for it: each group has its own.
fn take(room: &mut usize, value: Value) -> Result<Value, String> {
    let left = room.checked_sub(functions::size(&value)?);
    *room = left.unwrap_or(0);
    left.map(|_| value)
        .ok_or_else(|| "the summary values of the table are too large".into())
}

/// `summary` of the numbers among `values`; `None` without one and for a result out of range.
fn number(values: &[&Value], summary: impl Fn(&[f64]) -> Option<f64>) -> Option<Value> {
    let numbers: Vec<f64> = values
        .iter()
        .filter_map(|value| match value {
            Value::Number(n) if n.is_finite() => Some(*n),
            _ => None,
        })
        .collect();
    if numbers.is_empty() {
        return None;
    }
    summary(&numbers)
        .filter(|n| n.is_finite())
        .map(Value::Number)
}

fn sum(numbers: &[f64]) -> f64 {
    numbers.iter().sum()
}

fn spread(numbers: &[f64]) -> Option<f64> {
    let min = numbers.iter().copied().reduce(f64::min)?;
    let max = numbers.iter().copied().reduce(f64::max)?;
    Some(max - min)
}

fn median(numbers: &[f64]) -> Option<f64> {
    let mut sorted = numbers.to_vec();
    sorted.sort_by(f64::total_cmp);
    let upper = *sorted.get(sorted.len() / 2)?;
    if sorted.len() % 2 == 1 {
        return Some(upper);
    }
    let lower = *sorted.get(sorted.len() / 2 - 1)?;
    Some(lower / 2.0 + upper / 2.0)
}

/// The standard deviation of the whole population.
fn stddev(numbers: &[f64]) -> Option<f64> {
    let mean = sum(numbers) / numbers.len() as f64;
    let squares: f64 = numbers.iter().map(|n| (n - mean).powi(2)).sum();
    Some((squares / numbers.len() as f64).sqrt())
}

/// The earliest or the latest date among `values`.
fn date(values: &[&Value], latest: bool) -> Option<Date> {
    let dates = values.iter().filter_map(|value| match value {
        Value::Date(date) => Some(*date),
        _ => None,
    });
    if latest {
        dates.max_by_key(|d| d.millis)
    } else {
        dates.min_by_key(|d| d.millis)
    }
}

/// How many checkboxes are `wanted`; `None` without a checkbox.
fn checked(values: &[&Value], wanted: bool) -> Option<Value> {
    let boxes = values.iter().filter_map(|value| match value {
        Value::Bool(b) => Some(*b),
        _ => None,
    });
    let (mut any, mut count) = (false, 0u32);
    for b in boxes {
        any = true;
        count += u32::from(b == wanted);
    }
    any.then(|| Value::Number(count.into()))
}

/// The values of a column in the order of the rows; an error is that of a failed formula.
pub(super) type Values = Vec<Result<Value, String>>;

/// How the values of a column are summed.
#[derive(Debug, Clone)]
enum Rule {
    BuiltIn(Summary),
    /// A formula of the base, or why it cannot be evaluated.
    Formula(Rc<Result<Expr, String>>),
}

/// The formula `name` of the base, whose expression is `source`.
fn formula(name: &str, source: Option<&str>, patterns: &Patterns) -> Rule {
    let parsed = match source {
        Some(source) => expr::parse_summary(source, ("summary", name), patterns)
            .map_err(|e| format!("{e} in `{source}`")),
        None => Err("the expression must be a text".into()),
    };
    Rule::Formula(Rc::new(parsed.map_err(|e| failed(name, &e))))
}

fn failed(name: &str, error: &str) -> String {
    clip(&format!("summary `{name}`: {error}"), MAX_MESSAGE)
}

/// `values` as the list a formula takes; an error once it is too large.
fn list(values: &[&Value]) -> Result<Value, String> {
    let mut size = 0usize;
    for value in values {
        size = size.saturating_add(1 + functions::size(value)?);
        if size > MAX_VALUES {
            return Err("the values of the column are too large for a summary formula".into());
        }
    }
    Ok(Value::List(values.iter().copied().cloned().collect()))
}

/// The summaries of the shown table view, by column.
pub(super) struct Summaries {
    columns: Vec<Option<(String, Rule)>>,
}

impl Summaries {
    /// Reads `summaries` of `view` for the columns `sources`; `None` when no column has one. A
    /// name is one of the formulas of the base (`defined`), which wins, or built in; any other is
    /// named in `unsupported`. A property without a column is ignored. The error is the message the tab shows.
    pub(super) fn compile(
        view: &View,
        sources: &[Source],
        defined: &[(String, Option<String>)],
        patterns: &Patterns,
        unsupported: &mut Vec<String>,
    ) -> Result<Option<Summaries>, String> {
        let invalid =
            || "Invalid base: `summaries` of the view must map properties to summary names.";
        let map = match &view.summaries {
            None | Some(Yaml::Null) => return Ok(None),
            Some(Yaml::Sequence(items)) if items.is_empty() => return Ok(None),
            Some(Yaml::String(s)) if s.trim().is_empty() => return Ok(None),
            Some(Yaml::Mapping(map)) => map,
            Some(_) => return Err(invalid().into()),
        };
        let mut columns = vec![None; sources.len()];
        for (property, name) in map {
            let (Some(property), Some(name)) = (property.as_str(), name.as_str()) else {
                return Err(invalid().into());
            };
            let Some(source) = source_of(property) else {
                continue;
            };
            if !sources.contains(&source) {
                continue;
            }
            let rule = match defined.iter().find(|(n, _)| n == name) {
                Some((_, source)) => formula(name, source.as_deref(), patterns),
                None => match Summary::from_name(name) {
                    Some(summary) => Rule::BuiltIn(summary),
                    None => {
                        unsupported.push(format!("summary {name} of {property}"));
                        continue;
                    }
                },
            };
            for (column, _) in columns
                .iter_mut()
                .zip(sources)
                .filter(|(_, s)| **s == source)
            {
                // The first entry of a property wins: `price` before `note.price`.
                column.get_or_insert_with(|| (name.to_string(), rule.clone()));
            }
        }
        Ok(columns
            .iter()
            .any(Option::is_some)
            .then_some(Summaries { columns }))
    }

    /// Whether the values of the column at `index` are needed.
    pub(super) fn sums(&self, index: usize) -> bool {
        self.columns.get(index).is_some_and(Option::is_some)
    }

    /// One entry per column over the `rows` of `values`, which holds the values of the columns
    /// that are summed. `evaluate` gives the value of a formula with the list as `values`; `room`
    /// is what is left for the values of the formulas of the table.
    pub(super) fn over(
        &self,
        values: &[Values],
        rows: Range<usize>,
        room: &mut usize,
        evaluate: &dyn Fn(&Expr, &Value) -> Result<Value, String>,
    ) -> Vec<Option<BaseSummary>> {
        self.columns
            .iter()
            .zip(values)
            .map(|(column, values)| {
                let (name, rule) = column.as_ref()?;
                let values: Result<Vec<&Value>, &String> = values
                    .get(rows.clone())
                    .unwrap_or_default()
                    .iter()
                    .map(Result::as_ref)
                    .collect();
                let value = match (values, rule) {
                    (Err(error), _) => BaseCell::error(error.clone()),
                    (Ok(values), Rule::BuiltIn(summary)) => summary
                        .of(&values)
                        .map_or_else(BaseCell::default, value_cell),
                    (Ok(values), Rule::Formula(formula)) => match formula.as_ref() {
                        Err(error) => BaseCell::error(error.clone()),
                        Ok(expr) => list(&values)
                            .and_then(|list| evaluate(expr, &list))
                            .and_then(functions::bounded)
                            .and_then(|value| take(room, value))
                            .map_or_else(|e| BaseCell::error(failed(name, &e)), value_cell),
                    },
                };
                Some(BaseSummary {
                    name: name.clone(),
                    value,
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod built_in {
    use super::*;

    fn of(name: &str, values: &[Value]) -> Option<Value> {
        let values: Vec<&Value> = values.iter().collect();
        Summary::from_name(name).unwrap().of(&values)
    }

    fn n(n: f64) -> Value {
        Value::Number(n)
    }

    fn day(text: &str) -> Value {
        Value::Date(Date::parse(text).unwrap())
    }

    fn text(text: &str) -> Value {
        Value::Text(text.into())
    }

    /// Numbers, a text, a checkbox, a date and a row without a value.
    fn mixed() -> Vec<Value> {
        vec![
            n(2.0),
            n(4.0),
            text("9"),
            n(4.0),
            Value::Bool(true),
            day("2026-01-02"),
            Value::Null,
            n(10.0),
        ]
    }

    #[test]
    fn number_summaries_leave_other_values_out() {
        for (name, wanted) in [
            ("Average", 5.0),
            ("Min", 2.0),
            ("Max", 10.0),
            ("Sum", 20.0),
            ("Median", 4.0),
            ("Stddev", 3.0),
            ("Range", 8.0),
        ] {
            assert_eq!(of(name, &mixed()), Some(n(wanted)), "{name}");
        }
    }

    #[test]
    fn median_of_an_odd_and_an_even_count() {
        assert_eq!(of("Median", &[n(9.0), n(1.0), n(5.0)]), Some(n(5.0)));
        assert_eq!(
            of("Median", &[n(9.0), n(1.0), n(5.0), n(2.0)]),
            Some(n(3.5))
        );
    }

    #[test]
    fn date_summaries_take_dates_only() {
        let dates = [day("2026-01-05"), text("2000-01-01"), day("2026-01-02")];
        assert_eq!(of("Earliest", &dates), Some(day("2026-01-02")));
        assert_eq!(of("Latest", &dates), Some(day("2026-01-05")));
        let between = Duration::between(
            Date::parse("2026-01-02").unwrap(),
            Date::parse("2026-01-05").unwrap(),
        );
        assert_eq!(of("Range", &dates), Some(Value::Duration(between)));
    }

    #[test]
    fn checkbox_summaries_count_checkboxes() {
        let boxes = [Value::Bool(true), text("true"), Value::Bool(true), n(0.0)];
        assert_eq!(of("Checked", &boxes), Some(n(2.0)));
        assert_eq!(of("Unchecked", &boxes), Some(n(0.0)));
    }

    #[test]
    fn empty_filled_and_unique_take_every_value() {
        let values = [
            n(1.0),
            n(1.0),
            text("1"),
            text(""),
            Value::Null,
            Value::List(Vec::new()),
            Value::Bool(false),
        ];
        assert_eq!(of("Empty", &values), Some(n(3.0)));
        assert_eq!(of("Filled", &values), Some(n(4.0)));
        assert_eq!(of("Unique", &values), Some(n(3.0)));
        assert_eq!(of("Unique", &[Value::Null]), Some(n(0.0)));
    }

    #[test]
    fn without_a_fitting_value_the_summary_is_empty() {
        for (name, _) in NAMES {
            assert_eq!(of(name, &[]), None, "{name}");
        }
        let texts = [text("a")];
        for name in [
            "Average",
            "Min",
            "Max",
            "Sum",
            "Median",
            "Stddev",
            "Range",
            "Earliest",
            "Latest",
            "Checked",
            "Unchecked",
        ] {
            assert_eq!(of(name, &texts), None, "{name}");
        }
        assert_eq!(of("Sum", &[n(f64::MAX), n(f64::MAX)]), None);
    }

    #[test]
    fn a_name_is_matched_as_written() {
        assert_eq!(Summary::from_name("average"), None);
        assert_eq!(Summary::from_name("customAverage"), None);
    }
}
