//! `random()`: different numbers for every note and call, the same ones for the same time.

use std::collections::HashSet;

use super::*;

/// A vault with eight notes.
fn notes() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-random-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for n in 1..=8 {
        fs::write(vault.join(format!("{n}.md")), "text\n").unwrap();
    }
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

/// The rows of `source` at the time `now`: the path and the values of the cells.
fn rows(conn: &Connection, source: &str, now: i64) -> Vec<(String, Vec<serde_json::Value>)> {
    query(conn, source, None, None, None, now)
        .unwrap()
        .rows
        .into_iter()
        .map(|row| (row.path, row.cells.into_iter().map(|c| c.value).collect()))
        .collect()
}

fn number(value: &serde_json::Value) -> f64 {
    value
        .as_f64()
        .unwrap_or_else(|| panic!("no number: {value}"))
}

/// The numbers of a text of numbers joined by `,`.
fn numbers(value: &serde_json::Value) -> Vec<f64> {
    let text = value.as_str().unwrap_or_else(|| panic!("no text: {value}"));
    text.split(',').map(|n| n.parse().unwrap()).collect()
}

fn assert_all_different(found: &[f64]) {
    let distinct: HashSet<u64> = found.iter().map(|n| n.to_bits()).collect();
    assert_eq!(distinct.len(), found.len(), "{found:?}");
    assert!(found.iter().all(|n| (0.0..1.0).contains(n)), "{found:?}");
}

#[test]
fn every_note_formula_call_and_item_has_its_own_number() {
    let (_dir, conn) = notes();
    let source = r#"
formulas:
  a: random()
  b: random()
  two: '[random(), random()].join(",")'
  items: '[1, 2, 3].map(random()).join(",")'
  nested: '[1, 2].map([1, 2].map(random()).join(",")).join(",")'
  folded: '[1, 2, 3].reduce(acc + "," + random(), random())'
views:
  - type: table
    order: [formula.a, formula.b, formula.two, formula.items, formula.nested, formula.folded]
"#;

    let found: Vec<f64> = rows(&conn, source, 1_000)
        .iter()
        .flat_map(|(_, cells)| {
            let mut found = vec![number(&cells[0]), number(&cells[1])];
            found.extend(cells[2..].iter().flat_map(numbers));
            found
        })
        .collect();

    assert_eq!(found.len(), 8 * (1 + 1 + 2 + 3 + 4 + 4));
    assert_all_different(&found);
}

#[test]
fn the_rows_are_sorted_by_the_numbers_their_cells_show() {
    let (_dir, conn) = notes();
    // The filter and the sort use the formula inside a list function first, the cell outside.
    let source = r#"
formulas:
  r: random()
  inside: '[1, 2].map(formula.r).unique().join(",")'
  items: '[1, 2].map(random()).join(",")'
  used: '[1].map(formula.items).join(",")'
views:
  - type: table
    filters: '[1, 2].map(formula.r).unique().length == 1'
    order: [formula.r, formula.inside, formula.items, formula.used]
    sort:
      - property: formula.inside
      - property: formula.used
"#;

    let found = rows(&conn, source, 1_000);

    assert_eq!(found.len(), 8);
    let shown: Vec<f64> = found.iter().map(|(_, cells)| number(&cells[0])).collect();
    assert!(shown.windows(2).all(|w| w[0] < w[1]), "{shown:?}");
    for (path, cells) in &found {
        assert_eq!(numbers(&cells[1]), [number(&cells[0])], "{path}");
        assert_eq!(cells[2], cells[3], "{path}");
    }
}

#[test]
fn the_same_time_gives_the_same_rows_and_another_time_other_ones() {
    let (_dir, conn) = notes();
    let source = r#"
formulas:
  r: random()
views:
  - type: table
    order: [formula.r]
    sort:
      - property: formula.r
    limit: 5
"#;

    let first = rows(&conn, source, 1_000);

    assert_eq!(first.len(), 5);
    assert_eq!(rows(&conn, source, 1_000), first);
    let paths =
        |now| -> Vec<String> { rows(&conn, source, now).into_iter().map(|r| r.0).collect() };
    let loads: HashSet<Vec<String>> = (1_000..1_010).map(paths).collect();
    assert!(loads.len() > 1, "{loads:?}");
}

#[test]
fn a_filter_has_numbers_of_its_own() {
    let (_dir, conn) = notes();
    let source = r#"
filters: random() != formula.r
formulas:
  r: random()
views:
  - type: table
    filters: random() != formula.r
"#;

    assert_eq!(rows(&conn, source, 1_000).len(), 8);
}

#[test]
fn filter_entries_with_the_same_text_have_numbers_of_their_own() {
    let (_dir, conn) = notes();
    // With shared numbers, no note could pass an entry and its negation.
    let source = r#"
filters:
  and:
    - random() < 0.5
    - not:
        - random() < 0.5
views:
  - type: table
"#;

    let kept: usize = (1_000..1_020)
        .map(|now| rows(&conn, source, now).len())
        .sum();

    assert!(kept > 0);
}
