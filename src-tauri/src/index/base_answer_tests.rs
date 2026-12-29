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
        // HTML stays its source.
        (
            cell("html", json!("<b>a</b>\n&amp;")),
            json!("<b>a</b>\n&amp;"),
            "<b>a</b> &amp;",
        ),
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

fn answer_of(cells: Vec<Vec<Value>>, groups: Option<&[(Value, usize)]>) -> Answer {
    Answer {
        base: "N.base".into(),
        view: None,
        columns: Vec::new(),
        total: cells.len(),
        rows: cells
            .into_iter()
            .enumerate()
            .map(|(i, cells)| Row {
                path: format!("{i}.md"),
                cells,
            })
            .collect(),
        grouping: groups.map(|groups| Grouping {
            label: "State".into(),
            groups: groups
                .iter()
                .map(|(value, rows)| Group {
                    value: value.clone(),
                    rows: *rows,
                })
                .collect(),
        }),
        summaries: None,
        unsupported: vec!["summaries".into()],
    }
}

fn group_rows(answer: &Answer) -> Vec<usize> {
    let grouping = answer.grouping.as_ref().unwrap();
    grouping.groups.iter().map(|g| g.rows).collect()
}

#[test]
fn a_cap_cuts_the_rows_and_keeps_the_total() {
    for (rows, limit, wanted) in [(0, 2, 0), (2, 2, 2), (3, 2, 2)] {
        let got = cap(answer_of(vec![Vec::new(); rows], None), limit);
        assert_eq!((got.rows.len(), got.total), (wanted, rows), "{rows}");
        assert_eq!(got.unsupported, ["summaries"]);
    }
}

#[test]
fn the_groups_of_cut_rows_count_the_returned_rows_only() {
    let groups = [
        (json!("a"), 2),
        (json!("empty"), 0),
        (json!("b"), 2),
        (json!("later"), 0),
        (json!("c"), 1),
    ];
    let answer = || answer_of(vec![Vec::new(); 5], Some(&groups));
    assert_eq!(group_rows(&cap(answer(), 1)), [1]);
    assert_eq!(group_rows(&cap(answer(), 2)), [2]);
    assert_eq!(group_rows(&cap(answer(), 3)), [2, 0, 1]);
    // Nothing is cut: the empty groups stay.
    assert_eq!(group_rows(&cap(answer(), 5)), [2, 0, 2, 0, 1]);
}

#[test]
fn a_cap_cuts_long_values_of_cells_and_groups() {
    // `ä` has two bytes: the cut counts characters.
    let long = "ä".repeat(201);
    let short = "ä".repeat(200);
    let cut = format!("{}…", "ä".repeat(199));
    let item = "x".repeat(99);
    let cells = vec![
        json!(short),
        json!(long),
        json!({"text": long, "path": long, "url": long}),
        json!({"text": "Open", "path": null, "url": null}),
        json!({ "error": long }),
        // 99 + 2 + 99 is 200 characters.
        json!([item, item]),
        json!([item, item, "y"]),
        json!([long, "y"]),
        json!({"nested": "ok"}),
        json!({"nested": long}),
        json!(12.5),
        json!(true),
        Value::Null,
    ];
    let got = cap(answer_of(vec![cells], Some(&[(json!(long), 1)])), 50);
    assert_eq!(
        got.rows[0].cells,
        [
            json!(short),
            json!(cut),
            json!({"text": cut, "path": long, "url": cut}),
            json!({"text": "Open", "path": null, "url": null}),
            json!({ "error": cut }),
            json!([item, item]),
            json!([item, item, "…"]),
            json!(["…"]),
            json!({"nested": "ok"}),
            json!(format!("{{\"nested\":\"{}…", "ä".repeat(188))),
            json!(12.5),
            json!(true),
            Value::Null,
        ]
    );
    assert_eq!(got.grouping.unwrap().groups[0].value, json!(cut));
}

#[test]
fn a_cap_cuts_the_values_of_the_summaries_and_keeps_those_of_all_rows() {
    let mut answer = answer_of(vec![Vec::new(); 3], None);
    let summary = |value| {
        Some(Summary {
            name: "Sum".into(),
            value,
        })
    };
    answer.summaries = Some(vec![
        None,
        summary(json!("x".repeat(201))),
        summary(json!(3)),
    ]);
    let got = cap(answer, 1).summaries.unwrap();
    assert!(got[0].is_none());
    let values: Vec<&Value> = got.iter().flatten().map(|s| &s.value).collect();
    assert_eq!(values, [&json!(format!("{}…", "x".repeat(199))), &json!(3)]);
}

#[test]
fn html_is_capped_as_a_text() {
    let source = format!("<b>{}</b>", "x".repeat(200));
    let value = cell_json(&cell("html", json!(source)));

    let got = cap(answer_of(vec![vec![value]], None), 50);

    let cut = format!("<b>{}…", "x".repeat(196));
    assert_eq!(got.rows[0].cells, [json!(cut)]);
}

#[test]
fn an_image_is_its_path_or_address_in_json_and_text() {
    let value = json!({
        "text": "art/a.png",
        "image": { "type": "path", "value": "art/a.png" },
    });
    let image = cell("image", value);

    assert_eq!(cell_json(&image), json!("art/a.png"));
    assert_eq!(cell_text(&image), "art/a.png");
}

#[test]
fn an_icon_is_its_name_in_json_and_text() {
    let icon = cell("icon", json!("arrow-right"));
    assert_eq!(cell_json(&icon), json!("arrow-right"));
    assert_eq!(cell_text(&icon), "arrow-right");
}
