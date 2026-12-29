//! `html()` and `escapeHTML()`: the core marks a text as HTML and uses its source everywhere else.

use super::*;

/// Notes with a property `word` each; `none.md` has none.
fn words(words: &[(&str, &str)]) -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-html-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for (name, word) in words {
        let text = format!("---\nword: {}\ncount: 3\n---\n", json!(word));
        fs::write(vault.join(format!("{name}.md")), text).unwrap();
    }
    fs::write(vault.join("none.md"), "text\n").unwrap();
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

/// The rows of a view of the formula `x`: the HTML of the word in bold.
fn bold(conn: &Connection, view: &str) -> BaseResult {
    let source = format!(
        "formulas:\n  x: html(\"<b>\" + word + \"</b>\")\nviews:\n  - type: table\n{view}    order: [formula.x]\n"
    );
    query_now(conn, &source, None).unwrap()
}

fn rows(result: &BaseResult) -> Vec<&str> {
    result.rows.iter().map(|r| r.path.as_str()).collect()
}

#[test]
fn html_is_a_value_of_its_own_type_with_its_source() {
    let (_dir, conn) = words(&[("a", "Fish & \"Chips\"")]);
    let text = |value: &str| cell("text", json!(value));
    for (expression, wanted) in [
        (
            "html(\"<b>\" + word + \"</b>\")",
            cell("html", json!("<b>Fish & \"Chips\"</b>")),
        ),
        ("html(\"\")", cell("html", json!(""))),
        (
            "html(\"<b>\").isType(\"html\")",
            cell("checkbox", json!(true)),
        ),
        (
            "html(\"<b>\").isType(\"string\")",
            cell("checkbox", json!(false)),
        ),
        ("\"<b>\".isType(\"html\")", cell("checkbox", json!(false))),
        ("if(html(\"\"), 1, 2)", cell("number", json!(2))),
        ("html(\"<b>a</b>\").toString()", text("<b>a</b>")),
        ("[html(\"<i>\"), \"b\"].join(\"-\")", text("<i>-b")),
        ("[html(\"<i>\"), \"b\"]", cell("list", json!(["<i>", "b"]))),
        // The source sorts and repeats like the same text.
        (
            "[html(\"c\"), \"b\", html(\"a\"), \"a\"].sort().unique()",
            cell("list", json!(["a", "b", "c"])),
        ),
    ] {
        assert_eq!(evaluated(&conn, "a.md", expression), wanted, "{expression}");
    }
}

#[test]
fn escape_html_writes_the_characters_of_html_as_entities() {
    let (_dir, conn) = words(&[("a", "<a href=\"x\">Tom & 'Ä'</a> &amp;")]);
    assert_eq!(
        evaluated(&conn, "a.md", "escapeHTML(word)"),
        cell(
            "text",
            json!("&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Ä&#39;&lt;/a&gt; &amp;amp;")
        )
    );
}

#[test]
fn a_missing_argument_has_no_value_and_another_type_is_an_error() {
    let (_dir, conn) = words(&[("a", "x")]);
    for function in ["html", "escapeHTML"] {
        let missing = evaluated(&conn, "none.md", &format!("{function}(word)"));
        assert_eq!(missing, BaseCell::default(), "{function}");
        for (argument, kind) in [("count", "number"), ("[word]", "list")] {
            assert_eq!(
                evaluated(&conn, "a.md", &format!("{function}({argument})")),
                cell(
                    "error",
                    json!(format!("`{function}` takes a text, found a {kind}"))
                )
            );
        }
    }
}

#[test]
fn the_size_limits_of_a_value_apply() {
    // The property alone is beyond the limit of 100 000 a function may build.
    let long = "a".repeat(100_001);
    let (_dir, conn) = words(&[("a", &long)]);
    let error = cell("error", json!("the value is too large"));
    for expression in [
        "html(word)",
        "escapeHTML(word)",
        // Only its entities are too long.
        "escapeHTML(\"<\".repeat(30000))",
        "[html(\"a\".repeat(60000)), html(\"a\".repeat(60000))]",
    ] {
        assert_eq!(evaluated(&conn, "a.md", expression), error, "{expression}");
    }
    let fits = evaluated(&conn, "a.md", "html(\"a\".repeat(100000))");
    assert_eq!(fits.kind.as_deref(), Some("html"));
}

#[test]
fn rows_sort_by_the_source_and_missing_ones_come_last() {
    let (_dir, conn) = words(&[("a", "Zebra"), ("b", "Ärger"), ("c", "Berg")]);
    let sorted = |direction: &str| {
        let sort = format!("    sort: [{{ property: formula.x, direction: {direction} }}]\n");
        rows(&bold(&conn, &sort)).join(" ")
    };
    assert_eq!(sorted("ASC"), "b.md c.md a.md none.md");
    assert_eq!(sorted("DESC"), "a.md c.md b.md none.md");
}

#[test]
fn rows_group_by_the_source_which_is_also_the_heading() {
    let (_dir, conn) = words(&[("a", "Zebra"), ("b", "Berg"), ("c", "Zebra")]);
    let headings = |result: BaseResult| -> Vec<(serde_json::Value, usize)> {
        let groups = result.grouping.unwrap().groups;
        groups
            .into_iter()
            .map(|g| (g.value.value, g.rows))
            .collect()
    };
    assert_eq!(
        headings(bold(&conn, "    groupBy: { property: formula.x }\n")),
        [
            (json!("<b>Berg</b>"), 1),
            (json!("<b>Zebra</b>"), 2),
            (json!(null), 1)
        ]
    );
    let listed = "    groupBy: { property: formula.x }\n    groupOrder: [\"<b>Zebra</b>\"]\n";
    assert_eq!(headings(bold(&conn, listed)), [(json!("<b>Zebra</b>"), 2)]);
}
