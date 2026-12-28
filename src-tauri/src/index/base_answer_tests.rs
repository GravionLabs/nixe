use serde_json::json;

use super::*;

fn view(name: Option<&str>) -> BaseView {
    BaseView {
        name: name.map(str::to_string),
        kind: "table".into(),
    }
}

fn cell(kind: &str, value: Value) -> BaseCell {
    BaseCell {
        kind: Some(kind.into()),
        value,
    }
}

#[test]
fn a_view_is_chosen_by_name_exactly_then_ignoring_case_then_by_number() {
    let views = [
        view(Some("books")),
        view(None),
        view(Some("Books")),
        view(Some("View 2")),
        view(None),
    ];
    assert_eq!(view_index(&views, "Books"), Some(2));
    assert_eq!(view_index(&views, "BOOKS"), Some(0));
    // A view with that name wins over the unnamed second view.
    assert_eq!(view_index(&views, "View 2"), Some(3));
    assert_eq!(view_index(&views, "view 5"), Some(4));
    // `View 1` has a name, so it is not chosen by its place.
    assert_eq!(view_index(&views, "View 1"), None);
    assert_eq!(view_index(&views, "Missing"), None);
}

#[test]
fn a_base_is_named_by_path_or_unique_name_with_or_without_extension() {
    let paths: Vec<String> = [
        "Notes.base",
        "a/C# tips.base",
        "a/Deep.BASE",
        "a/Twin.base",
        "b/Twin.base",
    ]
    .map(String::from)
    .to_vec();
    for (name, wanted) in [
        ("Notes", Some("Notes.base")),
        ("./notes.base", Some("Notes.base")),
        ("deep", Some("a/Deep.BASE")),
        ("A/DEEP.base", Some("a/Deep.BASE")),
        ("a/C# tips", Some("a/C# tips.base")),
        ("b/twin", Some("b/Twin.base")),
        ("Twin", None),
        ("Missing", None),
        ("", None),
    ] {
        assert_eq!(base_path(name, &paths).as_deref(), wanted, "{name}");
    }
}

#[test]
fn each_kind_of_cell_as_json_and_as_text() {
    let link = json!({"text": "The\tbook", "path": "Book.md", "url": null});
    for (cell, value, text) in [
        (BaseCell::default(), Value::Null, ""),
        (
            cell("text", json!("a\tb\r\nc")),
            json!("a\tb\r\nc"),
            "a b  c",
        ),
        (cell("number", json!(3)), json!(3), "3"),
        (cell("checkbox", json!(true)), json!(true), "true"),
        (cell("checkbox", json!(false)), json!(false), "false"),
        (
            cell("date", json!("2026-06-10")),
            json!("2026-06-10"),
            "2026-06-10",
        ),
        (
            cell("list", json!(["a", 2, null])),
            json!(["a", 2, null]),
            "a, 2, ",
        ),
        (cell("link", link.clone()), link, "The book"),
        (
            cell("error", json!("no such function")),
            json!({"error": "no such function"}),
            "Error: no such function",
        ),
    ] {
        assert_eq!(cell_json(&cell), value, "{cell:?}");
        assert_eq!(cell_text(&cell), text, "{cell:?}");
    }
}
