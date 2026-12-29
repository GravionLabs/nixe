//! `icon()`: the core only passes the name on; the frontend has the icons.

use super::*;

/// The cell of the formula `x` on the only note, `a.md`.
fn value(expression: &str) -> BaseCell {
    let (_dir, conn) = covers(&[("a", "root")]);
    let source = format!(
        "formulas:\n  x: {}\nfilters: file.path == \"notes/a.md\"\nviews:\n  - type: table\n    order: [formula.x]\n",
        json!(expression)
    );
    query_now(&conn, &source, None).unwrap().rows[0].cells[0].clone()
}

#[test]
fn an_icon_is_a_cell_with_its_name_as_written() {
    for (expression, name) in [
        ("icon(\"arrow-right\")", "arrow-right"),
        ("icon(\"lucide-star\")", "lucide-star"),
        ("icon(\"no such icon\")", "no such icon"),
        ("icon(icon(\"star\"))", "star"),
    ] {
        assert_eq!(value(expression), cell("icon", json!(name)), "{expression}");
    }
    assert_eq!(value("icon(missing)"), BaseCell::default());
    let error = value("icon(1)");
    assert_eq!(error.kind.as_deref(), Some("error"));
    assert!(error
        .value
        .as_str()
        .unwrap()
        .contains("`icon` takes a text"));
}

#[test]
fn an_icon_is_its_own_type_and_its_name_wherever_it_is_a_text() {
    let yes = cell("checkbox", json!(true));
    let no = cell("checkbox", json!(false));
    assert_eq!(value("icon(\"star\").isType(\"icon\")"), yes);
    assert_eq!(value("icon(\"star\").isType(\"string\")"), no);
    assert_eq!(value("icon(\"star\").isTruthy()"), yes);
    assert_eq!(value("icon(\"\").isTruthy()"), no);
    assert_eq!(value("icon(\"star\") == icon(\"star\")"), yes);
    assert_eq!(value("icon(\"star\") == \"star\""), no);
    assert_eq!(
        value("icon(\"star\").toString()"),
        cell("text", json!("star"))
    );
    assert_eq!(
        value("[icon(\"b\"), \"c\", icon(\"a\")].sort()"),
        cell("list", json!(["a", "b", "c"]))
    );
    assert_eq!(
        value("[icon(\"a\"), icon(\"a\"), \"a\"].unique()"),
        cell("list", json!(["a", "a"]))
    );
}

#[test]
fn a_link_shows_the_name_of_its_icon() {
    assert_eq!(
        value("link(\"a\", icon(\"plus\"))"),
        cell(
            "link",
            json!({ "text": "plus", "path": "notes/a.md", "url": null })
        )
    );
}

#[test]
fn rows_sort_and_group_by_the_name_of_an_icon() {
    let (_dir, conn) = covers(&[("a", "star"), ("b", "arrow-right"), ("c", "plus")]);
    let source = "formulas:\n  x: icon(cover)\nfilters: file.ext == \"md\"\nviews:\n  - type: table\n    order: [file.name, formula.x]\n    sort:\n      - property: formula.x\n        direction: ASC\n";
    let result = query_now(&conn, source, None).unwrap();
    let names: Vec<_> = result.rows.iter().map(|r| r.path.as_str()).collect();
    assert_eq!(names, ["notes/b.md", "notes/c.md", "notes/a.md"]);
}
