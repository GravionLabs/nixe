//! The functions of a list.

use super::*;

#[test]
fn list_functions() {
    let (_dir, conn) = calendar();
    assert_cells(
        &conn,
        "checkbox",
        &[
            ("[1,2,3].contains(2)", json!(true)),
            ("marks.contains(9)", json!(false)),
            ("marks.contains(\"3\")", json!(false)),
            ("[1,2,3].containsAll(2,3)", json!(true)),
            ("[1,2,3].containsAll(2,4)", json!(false)),
            ("[1,2,3].containsAny(3,4)", json!(true)),
            ("[1,2,3].containsAny(4,5)", json!(false)),
            ("days.contains(date(\"2026-06-10\"))", json!(true)),
            ("[1,2,3].isEmpty()", json!(false)),
            ("empty.isEmpty()", json!(true)),
        ],
    );
    assert_cells(
        &conn,
        "list",
        &[
            ("[1,[2,3]].flat()", json!([1, 2, 3])),
            // One level.
            ("nested.flat()", json!([1, 2, [3]])),
            ("[1,2,2,3].unique()", json!([1, 2, 3])),
            ("words.unique()", json!(["c", "a", "b"])),
            ("[1, \"1\", 1].unique()", json!([1, "1"])),
            (
                "[link(\"Open\"), link(\"Open.md\")].unique()",
                json!(["Open"]),
            ),
            ("marks.sort()", json!([1, 1, 2, 3, 3])),
            ("[\"c\", \"a\", \"b\"].sort()", json!(["a", "b", "c"])),
            ("[10, 9, -1].sort()", json!([-1, 9, 10])),
            ("[today(), due].sort()", json!(["2026-06-10", "2026-06-15"])),
            (
                "[missing, \"a\", 2, true].sort()",
                json!([true, 2, "a", null]),
            ),
            ("[1,2,3].reverse()", json!([3, 2, 1])),
            ("[1,2,3,4].slice(1,3)", json!([2, 3])),
            ("[1,2,3,4].slice(2)", json!([3, 4])),
            ("[1,2,3,4].slice(-2)", json!([3, 4])),
            ("[1,2,3,4].slice(3,1)", json!([])),
            ("[1,2,3,4].slice(-9,9)", json!([1, 2, 3, 4])),
            ("empty.sort().reverse().unique().flat()", json!([])),
        ],
    );
    assert_cells(
        &conn,
        "text",
        &[
            ("[1,2,3].join(\",\")", json!("1,2,3")),
            ("words.join(\" / \")", json!("c / a / b / a")),
            ("empty.join(\",\")", json!("")),
        ],
    );
    assert_cells(
        &conn,
        "number",
        &[("marks.length", json!(5)), ("empty.length", json!(0))],
    );
    // The property itself is not changed.
    assert_cells(
        &conn,
        "text",
        &[(
            "marks.sort().join(\"\") + \" \" + marks.join(\"\")",
            json!("11233 31231"),
        )],
    );
    for expression in [
        "missing.join(\",\")",
        "missing.sort()",
        "marks.contains(missing)",
        "marks.join(missing)",
        "marks.slice(missing)",
    ] {
        assert_eq!(
            at_clock(&conn, expression),
            BaseCell::default(),
            "{expression}"
        );
    }
}

const TOO_LONG: &str = "the list functions take too long";

/// A vault with the notes `(path, frontmatter)`.
fn vault_of(notes: &[(&str, &str)]) -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-each-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for (path, frontmatter) in notes {
        fs::write(vault.join(path), format!("---\n{frontmatter}\n---\n")).unwrap();
    }
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

/// A note with numbers, texts, lists and properties named like the names of the list functions.
fn mixed() -> (TestDir, Connection) {
    vault_of(&[(
        "Done.md",
        "mixed: [3, a, 7, 5]\nlists: [[1, 2, 3], [4], []]\nempty: []\nword: text\nlimit: 2\n\
         value: own value\nindex: own index\nacc: own acc",
    )])
}

/// The base with `formulas`, whose first table shows `columns`.
fn base_of(formulas: &[(&str, &str)], columns: &[&str]) -> serde_json::Value {
    let formulas: serde_json::Map<String, serde_json::Value> = formulas
        .iter()
        .map(|(name, source)| (name.to_string(), json!(source)))
        .collect();
    json!({ "formulas": formulas, "views": [{ "type": "table", "order": columns }] })
}

/// The first `count` numbers as a property `big`, 9 characters each.
fn big(count: usize) -> String {
    let items: Vec<String> = (0..count).map(|i| format!("x{i:08}")).collect();
    format!("big: [{}]", items.join(", "))
}

#[test]
fn filter_map_and_reduce_run_an_expression_for_each_item() {
    let (_dir, conn) = mixed();
    for (expression, wanted) in [
        ("[1,2,3,4].filter(value > 2)", json!([3, 4])),
        ("[1,2,3,4].map(value + 1)", json!([2, 3, 4, 5])),
        ("[1,2,3].reduce(acc + value, 0)", json!(6)),
        (
            "mixed.filter(value.isType(\"number\")).reduce(if(acc == null || value > acc, value, \
             acc), null)",
            json!(7),
        ),
        // `index` counts from 0.
        ("mixed.map(index)", json!([0, 1, 2, 3])),
        ("mixed.filter(index > 1)", json!([7, 5])),
        ("mixed.reduce(acc + index, \"\")", json!("0123")),
        // Without an item the expression never runs.
        ("empty.map(value.lower())", json!([])),
        ("empty.filter(value)", json!([])),
        ("empty.reduce(acc + value, 5)", json!(5)),
        ("[1,2].map(null)", json!([null, null])),
        // A missing list has no value.
        ("missing.map(value)", json!(null)),
        ("missing.filter(value)", json!(null)),
        ("missing.reduce(acc, 1)", json!(null)),
    ] {
        assert_eq!(at_clock(&conn, expression).value, wanted, "{expression}");
    }
}

#[test]
fn the_names_of_an_item_are_those_of_the_innermost_list_function() {
    let (_dir, conn) = mixed();
    for (expression, wanted) in [
        (
            "lists.map(value.filter(value > 1).length)",
            json!([2, 1, 0]),
        ),
        (
            "lists.map([7, 8].map(index).length + index)",
            json!([2, 3, 4]),
        ),
        // The start of an inner `reduce` still belongs to the outer item.
        (
            "[10, 20].map([1, 2].reduce(acc + value, value))",
            json!([13, 23]),
        ),
        // Elsewhere they are properties of the note, `acc` also in `filter` and `map`.
        ("value + index + acc", json!("own valueown indexown acc")),
        ("[1].map(acc)", json!(["own acc"])),
        ("[\"own acc\"].filter(value == acc)", json!(["own acc"])),
        ("[1].reduce([2].map(acc), 0)", json!(["own acc"])),
        ("[1].reduce(value, 0) + value", json!("1own value")),
        ("[1].reduce(acc, acc)", json!("own acc")),
        ("[1].map(note.value)", json!(["own value"])),
        ("null", json!(null)),
        ("missing == null", json!(true)),
        ("null.isType(\"null\")", json!(true)),
    ] {
        assert_eq!(at_clock(&conn, expression).value, wanted, "{expression}");
    }
}

#[test]
fn an_expression_for_items_reads_the_note_this_and_formulas() {
    let (_dir, conn) = mixed();
    // `own` is evaluated inside of a list function and reads the property all the same.
    let mut source = base_of(
        &[
            ("own", "value"),
            ("x", "[1, 2, 3].filter(value > limit)"),
            ("y", "[1].map(file.name + this.file.name + formula.own)"),
        ],
        &["formula.x", "formula.y"],
    );
    let shown = |source: &serde_json::Value| {
        let this = Some("Done.md");
        query(&conn, &source.to_string(), None, None, this, 0).map_err(|e| e.to_string())
    };
    assert_eq!(
        shown(&source).unwrap().rows[0].cells,
        [
            cell("list", json!([3])),
            cell("list", json!(["Done.mdDone.mdown value"])),
        ]
    );
    source["filters"] = json!("[\"own value\"].map(formula.own == value).contains(true)");
    assert_eq!(shown(&source).unwrap().rows.len(), 1);
}

#[test]
fn a_cycle_through_a_list_function_is_named() {
    let (_dir, conn) = mixed();
    for through in [
        "[1].map(formula.a)",
        "formula.a.filter(true)",
        "[1].reduce(1, formula.a)",
    ] {
        let source = base_of(&[("a", "formula.b"), ("b", through)], &["formula.a"]);
        let result = query_now(&conn, &source.to_string(), None).unwrap();
        assert_eq!(
            result.rows[0].cells[0],
            cell("error", json!("the formulas form a cycle: `a` → `b` → `a`")),
            "{through}"
        );
    }
}

#[test]
fn an_error_of_an_item_or_of_the_list_is_the_error_of_the_cell() {
    let (_dir, conn) = mixed();
    for (expression, wanted) in [
        ("word.map(value)", "`map` is not available on a string"),
        (
            "limit.filter(value)",
            "`filter` is not available on a number",
        ),
        (
            "limit.reduce(acc, 0)",
            "`reduce` is not available on a number",
        ),
        (
            "mixed.map(value.abs())",
            "`abs` is not available on a string",
        ),
        (
            "mixed.filter(value.abs() > 1)",
            "`abs` is not available on a string",
        ),
        (
            "mixed.reduce(value.abs(), 0)",
            "`abs` is not available on a string",
        ),
        ("[1, 2].map(\"x\".repeat(60000))", "the value is too large"),
    ] {
        let wanted = cell("error", json!(wanted));
        assert_eq!(at_clock(&conn, expression), wanted, "{expression}");
    }
    // The names of the failed item are gone for the next formula of the note.
    let source = base_of(
        &[("bad", "mixed.map(value.abs())"), ("next", "value")],
        &["formula.bad", "formula.next"],
    );
    let result = query_now(&conn, &source.to_string(), None).unwrap();
    assert_eq!(result.rows[0].cells[1], cell("text", json!("own value")));
}

#[test]
fn rows_are_filtered_sorted_and_grouped_by_list_functions() {
    let (_dir, conn) = vault_of(&[
        ("a.md", "marks: [5, 1]"),
        ("b.md", "marks: [1, 2]"),
        ("c.md", "marks: [1]"),
        ("d.md", "other: 1"),
    ]);
    let source = json!({
        "formulas": { "sum": "marks.reduce(acc + value, 0)", "many": "marks.map(1).length > 1" },
        "filters": "marks.filter(value == 1).length > 0",
        "views": [{
            "type": "table",
            "sort": [{ "property": "formula.sum", "direction": "ASC" }],
            "groupBy": { "property": "formula.many", "direction": "DESC" },
        }],
    });
    let result = query_now(&conn, &source.to_string(), None).unwrap();
    assert_eq!(
        grouped(&result),
        [
            (json!(true), vec!["b.md", "a.md"]),
            (json!(false), vec!["c.md"]),
        ]
    );
}

/// More work than a query may do, with a small result.
const ENDLESS: &str = "big.filter(big.filter(value == index).length > 0).length";

#[test]
fn nested_functions_over_10_000_items_end_with_an_error() {
    let items = big(10_000);
    let (_dir, conn) = vault_of(&[("a.md", items.as_str()), ("b.md", "small: [1]")]);
    let source = base_of(
        &[("x", ENDLESS), ("y", "[1].map(value)"), ("z", "1 + 1")],
        &["formula.x", "formula.y", "formula.z"],
    );
    let result = query_now(&conn, &source.to_string(), None).unwrap();
    let error = cell("error", json!(TOO_LONG));
    // The bound is that of the query: nothing is left for another formula or another note.
    assert_eq!(
        result.rows[0].cells,
        [error.clone(), error.clone(), cell("number", json!(2))]
    );
    assert_eq!(result.rows[1].cells[1], error);
}

#[test]
fn a_filter_and_a_sort_that_take_too_long_are_errors_of_the_query() {
    let items = big(10_000);
    let (_dir, conn) = vault_of(&[("a.md", items.as_str())]);
    let error = query_now(&conn, &filtered(ENDLESS), None).unwrap_err();
    assert_eq!(
        error,
        format!("Error in view filters: {TOO_LONG} in `{ENDLESS}` for the note `a.md`.")
    );
    let mut source = base_of(&[("x", ENDLESS)], &["file.name"]);
    source["views"][0]["sort"] = json!([{ "property": "formula.x", "direction": "ASC" }]);
    assert_eq!(
        query_now(&conn, &source.to_string(), None).unwrap_err(),
        format!("Error in sort: {TOO_LONG} in `formula.x` for the note `a.md`.")
    );
}

#[test]
fn a_clicked_sort_that_takes_too_long_never_fails_the_filter() {
    let items = big(10_000);
    let (_dir, conn) = vault_of(&[("a.md", items.as_str()), ("b.md", "small: [1]")]);
    let mut source = base_of(&[("x", ENDLESS)], &["formula.x"]);
    source["filters"] = json!("[1].map(value).length == 1");
    let clicked = SortKey {
        property: "formula.x".into(),
        direction: arrange::Direction::Ascending,
    };
    let result = query(&conn, &source.to_string(), None, Some(&clicked), None, 0).unwrap();
    assert_eq!(result.rows.len(), 2);
    assert_eq!(result.rows[0].cells[0], cell("error", json!(TOO_LONG)));
}

#[test]
fn a_value_counts_with_its_size_and_a_search_with_what_it_looks_through() {
    // 5 000 rounds would count 50 000 at most, were it not for what each of them reads.
    let links: Vec<String> = (0..12_000).map(|i| format!("[[n{i}]]")).collect();
    let items = big(5_000);
    let (_dir, conn) = vault_of(&[(
        "a.md",
        &format!("{items}\nsmall: 1\n---\n{}", links.join(" ")),
    )]);
    for (body, ends) in [
        ("small == 2", true),
        ("big.length == 0", false),
        ("file.links.length == 0", false),
        ("file.hasLink(\"a\")", false),
        ("[\"a\", \"b\"].containsAny(value, index)", true),
        ("big.containsAny(1, 2, 3, 4, 5, 6)", false),
    ] {
        let value = at_first(&conn, &format!("big.filter({body}).length"));
        let wanted = if ends {
            cell("number", json!(0))
        } else {
            cell("error", json!(TOO_LONG))
        };
        assert_eq!(value, wanted, "{body}");
    }
}

/// The cell of the formula `expression` for the first note.
fn at_first(conn: &Connection, expression: &str) -> BaseCell {
    let source = base_of(&[("x", expression)], &["formula.x"]);
    let mut result = query_now(conn, &source.to_string(), None).unwrap();
    result.rows.remove(0).cells.remove(0)
}

#[test]
fn the_deepest_nesting_does_not_overflow_the_stack() {
    let (_dir, conn) = mixed();
    let nested = |depth: usize, inner: &str| {
        format!("{}{inner}{}", "[1].map(".repeat(depth), ")".repeat(depth))
    };
    let deepest = |cell: BaseCell| {
        let mut value = &cell.value;
        let mut depth = 0;
        while let Some(items) = value.as_array() {
            value = &items[0];
            depth += 1;
        }
        (depth, value.clone())
    };
    let sum = format!("value{}", " + 1".repeat(70));
    assert_eq!(deepest(at_clock(&conn, &nested(49, &sum))), (49, json!(71)));
    // One level more is refused by the parser.
    let refused = at_clock(&conn, &nested(50, "value"));
    let message = refused.value.as_str().unwrap();
    assert!(message.contains("nested too deeply"), "{message}");
    // A chain of list functions is as deep as it is long.
    let chain = format!("[1]{}", ".map(value + 1)".repeat(70));
    assert_eq!(at_clock(&conn, &chain).value, json!([71]));
}

#[test]
fn a_list_has_the_functions_of_the_built_in_summaries() {
    let (_dir, conn) = calendar();
    assert_cells(
        &conn,
        "number",
        &[
            ("[2,4,\"9\",null,4,10].mean()", json!(5)),
            ("[2,4,\"9\",null,4,10].sum()", json!(20)),
            ("[2,4,\"9\",null,4,10].min()", json!(2)),
            ("[2,4,\"9\",null,4,10].max()", json!(10)),
            ("[2,4,\"9\",null,4,10].median()", json!(4)),
            ("[2,4,\"9\",null,4,10].stddev()", json!(3)),
        ],
    );
    assert_cells(
        &conn,
        "date",
        &[
            (
                "[date(\"2026-01-05\"), 1, date(\"2026-01-02\")].earliest()",
                json!("2026-01-02"),
            ),
            (
                "[date(\"2026-01-05\"), 1, date(\"2026-01-02\")].latest()",
                json!("2026-01-05"),
            ),
        ],
    );
    assert_cells(
        &conn,
        "checkbox",
        &[
            ("[].sum().isType(\"null\")", json!(true)),
            ("[\"a\"].mean().isType(\"null\")", json!(true)),
            ("missing.mean().isType(\"null\")", json!(true)),
        ],
    );
}
