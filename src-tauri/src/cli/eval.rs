//! `nixe eval <set>`: the hit rate of the keyword search over an evaluation set
//! (`evals/README.md`, `docs/cli.md`).

use std::io::Write;
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use super::{one_root, CliError, Parsed};
use crate::index::{self, read, scan, search};

/// One query of a set and the note it should find.
#[derive(Debug, PartialEq, Eq)]
struct Case {
    query: String,
    /// Path of the note relative to the vault, with `/`.
    expected: String,
}

#[derive(Debug, Serialize)]
struct CaseResult {
    query: String,
    expected: String,
    /// 1-based position among the hits; `None` when the search does not return the note.
    rank: Option<usize>,
}

/// How many cases have their note among the first hits.
#[derive(Debug, PartialEq, Serialize)]
struct Rate {
    hits: usize,
    rate: f64,
}

#[derive(Debug, Serialize)]
struct Report {
    cases: Vec<CaseResult>,
    total: usize,
    top5: Rate,
    top10: Rate,
}

/// `nixe eval`: runs every query of the set through the search of one vault. It succeeds when
/// it ran, whatever the rates are.
pub(super) fn run(
    p: &Parsed,
    cwd: &Path,
    app_data: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    let [file] = p.positional.as_slice() else {
        return Err(CliError::Usage(
            "`eval` takes exactly one evaluation set".into(),
        ));
    };
    let failed = |e: String| CliError::Failed(format!("{file}: {e}"));
    let text = std::fs::read_to_string(cwd.join(file)).map_err(|e| failed(e.to_string()))?;
    let cases = parse_set(&text).map_err(failed)?;
    let root = one_root("eval", p, cwd, app_data)?;
    let mut conn = index::open(&index::index_path(app_data, &root))?;
    scan(&mut conn, &root, |_| {})?;
    let mut results = Vec::new();
    for (i, case) in cases.into_iter().enumerate() {
        // A misspelled or moved note would count as a miss of the search.
        if read::note_meta(&conn, &case.expected)?.is_none() {
            return Err(failed(format!(
                "case {}: {}: no such note in the vault",
                i + 1,
                case.expected
            )));
        }
        let hits = search::search(&conn, &case.query).map_err(|e| match e {
            search::SearchError::Invalid(_) => {
                failed(format!("case {}: {}: {e}", i + 1, case.query))
            }
            other => other.into(),
        })?;
        let rank = rank_of(hits.iter().map(|h| h.path.as_str()), &case.expected);
        results.push(CaseResult {
            query: case.query,
            expected: case.expected,
            rank,
        });
    }
    let report = report(results);
    let text = if p.json {
        let json =
            serde_json::to_string_pretty(&report).map_err(|e| CliError::Failed(e.to_string()))?;
        format!("{json}\n")
    } else {
        render(&report)
    };
    out.write_all(text.as_bytes())
        .map_err(|e| CliError::Failed(e.to_string()))
}

/// The cases of a set file; the message of an error names the case (counted from 1).
fn parse_set(text: &str) -> Result<Vec<Case>, String> {
    let set: Value = serde_json::from_str(text).map_err(|e| format!("not JSON: {e}"))?;
    let cases = set
        .as_object()
        .filter(|o| o.len() == 1)
        .and_then(|o| o.get("cases"))
        .and_then(Value::as_array)
        .filter(|c| !c.is_empty())
        .ok_or("expected an object with one field, `cases`, a list that is not empty")?;
    cases
        .iter()
        .enumerate()
        .map(|(i, case)| parse_case(case).map_err(|e| format!("case {}: {e}", i + 1)))
        .collect()
}

fn parse_case(case: &Value) -> Result<Case, String> {
    let fields = case.as_object().ok_or("not an object")?;
    if let Some(unknown) = fields
        .keys()
        .find(|k| !["query", "expected", "comment"].contains(&k.as_str()))
    {
        return Err(format!("unknown field `{unknown}`"));
    }
    let text = |name: &str| {
        fields
            .get(name)
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
            .ok_or_else(|| format!("`{name}` must be a text that is not empty"))
    };
    let (query, expected) = (text("query")?, text("expected")?);
    if expected.contains('\\')
        || expected
            .split('/')
            .any(|part| matches!(part, "" | "." | ".."))
    {
        return Err(format!(
            "`expected` must be a path relative to the vault, with `/`: {expected}"
        ));
    }
    if fields.get("comment").is_some_and(|c| !c.is_string()) {
        return Err("`comment` must be a text".into());
    }
    Ok(Case { query, expected })
}

/// The 1-based position of `expected` among the paths of the hits.
fn rank_of<'a>(mut hits: impl Iterator<Item = &'a str>, expected: &str) -> Option<usize> {
    hits.position(|path| path == expected).map(|i| i + 1)
}

fn report(cases: Vec<CaseResult>) -> Report {
    let total = cases.len();
    let within = |limit: usize| {
        let hits = cases
            .iter()
            .filter(|c| c.rank.is_some_and(|r| r <= limit))
            .count();
        Rate {
            hits,
            rate: hits as f64 / total.max(1) as f64,
        }
    };
    let (top5, top10) = (within(5), within(10));
    Report {
        cases,
        total,
        top5,
        top10,
    }
}

/// One line per case (rank, expected note, query), then the two rates.
fn render(report: &Report) -> String {
    let mut text = String::new();
    for c in &report.cases {
        let rank = c.rank.map_or("not found".to_string(), |r| r.to_string());
        text.push_str(&format!("{rank:>9}  {}  {}\n", c.expected, c.query));
    }
    for (name, rate) in [("first 5", &report.top5), ("first 10", &report.top10)] {
        text.push_str(&format!(
            "in the {name}: {}/{} ({:.1} %)\n",
            rate.hits,
            report.total,
            rate.rate * 100.0
        ));
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_set_gives_its_cases_with_or_without_a_comment() {
        let set = r#"{"cases": [
            {"query": "apple pie", "expected": "Food/Apple.md", "comment": "title"},
            {"query": "x", "expected": "x.md"}
        ]}"#;
        let cases = parse_set(set).unwrap();
        assert_eq!(cases.len(), 2);
        assert_eq!(cases[0].query, "apple pie");
        assert_eq!(cases[0].expected, "Food/Apple.md");
    }

    #[test]
    fn a_file_that_is_no_set_is_refused() {
        for set in [
            "[]",
            "{}",
            r#"{"cases": []}"#,
            r#"{"cases": {}}"#,
            r#"{"cases": [{"query": "a", "expected": "a.md"}], "more": 1}"#,
        ] {
            assert!(parse_set(set).unwrap_err().contains("`cases`"), "{set}");
        }
        assert!(parse_set("{").unwrap_err().starts_with("not JSON"));
    }

    #[test]
    fn a_wrong_case_is_named_by_its_number() {
        let good = r#"{"query": "a", "expected": "a.md"}"#;
        for (case, reason) in [
            ("1", "not an object"),
            (r#"{"expected": "a.md"}"#, "`query`"),
            (r#"{"query": "  ", "expected": "a.md"}"#, "`query`"),
            (r#"{"query": "a"}"#, "`expected`"),
            (r#"{"query": "a", "expected": 2}"#, "`expected`"),
            (r#"{"query": "a", "expected": "/a.md"}"#, "relative"),
            (r#"{"query": "a", "expected": "./a.md"}"#, "relative"),
            (r#"{"query": "a", "expected": "../a.md"}"#, "relative"),
            (r#"{"query": "a", "expected": "b\\a.md"}"#, "relative"),
            (
                r#"{"query": "a", "expected": "a.md", "comment": 1}"#,
                "`comment`",
            ),
            (
                r#"{"query": "a", "expected": "a.md", "expect": "b"}"#,
                "`expect`",
            ),
        ] {
            let error = parse_set(&format!(r#"{{"cases": [{good}, {case}]}}"#)).unwrap_err();
            assert!(error.starts_with("case 2: "), "{error}");
            assert!(error.contains(reason), "{error}");
        }
    }

    #[test]
    fn the_rank_is_the_position_of_the_expected_note() {
        let hits = ["a.md", "b.md"];
        assert_eq!(rank_of(hits.into_iter(), "a.md"), Some(1));
        assert_eq!(rank_of(hits.into_iter(), "b.md"), Some(2));
        assert_eq!(rank_of(hits.into_iter(), "c.md"), None);
        assert_eq!(rank_of(std::iter::empty(), "a.md"), None);
    }

    #[test]
    fn the_rates_count_the_ranks_up_to_five_and_ten() {
        let cases = [Some(1), Some(5), Some(6), Some(10), Some(11), None]
            .map(|rank| CaseResult {
                query: "q".into(),
                expected: "a.md".into(),
                rank,
            })
            .into();
        let report = report(cases);
        assert_eq!(report.total, 6);
        assert_eq!(
            report.top5,
            Rate {
                hits: 2,
                rate: 2.0 / 6.0
            }
        );
        assert_eq!(
            report.top10,
            Rate {
                hits: 4,
                rate: 4.0 / 6.0
            }
        );
    }
}
