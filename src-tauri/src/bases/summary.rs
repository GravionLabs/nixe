//! The summaries of a table: `summaries` of its view names one per property
//! (<https://obsidian.md/help/bases/syntax>, Summaries), computed over the values of the shown rows.

use std::collections::HashSet;
use std::ops::Range;

use serde_yaml_ng::Value as Yaml;

use super::arrange::is_missing;
use super::cell::value_cell;
use super::date::{Date, Duration};
use super::eval::Value;
use super::functions;
use super::parse::View;
use super::result::{BaseCell, BaseSummary};
use super::{source_of, Source};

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

/// The summaries of the shown table view, by column.
pub(super) struct Summaries {
    columns: Vec<Option<(String, Summary)>>,
}

impl Summaries {
    /// Reads `summaries` of `view` for the columns `sources`; `None` when no column has one. A
    /// name that is not built in is named in `unsupported`, a property without a column is
    /// ignored. The error is the message the tab shows.
    pub(super) fn compile(
        view: &View,
        sources: &[Source],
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
            let Some(summary) = Summary::from_name(name) else {
                unsupported.push(format!("summary {name} of {property}"));
                continue;
            };
            for (column, _) in columns
                .iter_mut()
                .zip(sources)
                .filter(|(_, s)| **s == source)
            {
                // The first entry of a property wins: `price` before `note.price`.
                column.get_or_insert_with(|| (name.to_string(), summary));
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
    /// that are summed.
    pub(super) fn over(&self, values: &[Values], rows: Range<usize>) -> Vec<Option<BaseSummary>> {
        self.columns
            .iter()
            .zip(values)
            .map(|(column, values)| {
                let (name, summary) = column.as_ref()?;
                let values: Result<Vec<&Value>, &String> = values
                    .get(rows.clone())
                    .unwrap_or_default()
                    .iter()
                    .map(Result::as_ref)
                    .collect();
                let value = match values {
                    Ok(values) => summary
                        .of(&values)
                        .map_or_else(BaseCell::default, value_cell),
                    Err(error) => BaseCell::error(error.clone()),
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
