//! Access to the items of a list and the fields of an object, over notes with nested properties.

use super::*;

const NOTE: &str = "Dune - Herbert.md";

/// A vault with a note whose properties hold lists and mappings, and a note without any.
fn nested() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-access-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    fs::write(
        vault.join(NOTE),
        "---\n\
         status: open\n\
         due: 2026-06-10\n\
         marks: [3, 1]\n\
         key: city\n\
         address:\n  City: Basel\n  city: Bern\n  Zip: 3000\n  year: old\n  length: long\n  \
         file: a.md\n\
         events:\n  - endTime: \"10:00\"\n  - endTime: \"11:00\"\n\
         none: {}\n\
         ---\n",
    )
    .unwrap();
    fs::write(vault.join("Empty.md"), "text\n").unwrap();
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

#[track_caller]
fn assert_cases(conn: &Connection, path: &str, cases: &[(&str, BaseCell)]) {
    for (expression, wanted) in cases {
        assert_eq!(&evaluated(conn, path, expression), wanted, "{expression}");
    }
}

fn text(value: &str) -> BaseCell {
    cell("text", json!(value))
}

fn number(value: i64) -> BaseCell {
    cell("number", json!(value))
}

#[test]
fn an_item_is_read_by_its_position() {
    let (_dir, conn) = nested();
    let none = BaseCell::default;
    assert_cases(
        &conn,
        NOTE,
        &[
            ("marks[0]", number(3)),
            ("marks[marks.length - 1]", number(1)),
            ("file.name.split(\" - \")[1]", text("Herbert.md")),
            ("[[1, 2], [3]][1][0]", number(3)),
            ("marks[2]", none()),
            ("marks[-1]", none()),
            ("marks[0.5]", none()),
            ("marks[\"0\".length == 1]", none()),
            ("marks[missing]", none()),
            ("missing[0]", none()),
        ],
    );
}

#[test]
fn a_field_of_an_object_is_read_by_its_name() {
    let (_dir, conn) = nested();
    let none = BaseCell::default;
    assert_cases(
        &conn,
        NOTE,
        &[
            // The exact name wins over one that differs in case only.
            ("address.city", text("Bern")),
            ("address.City", text("Basel")),
            ("address.zip", number(3000)),
            ("address[\"city\"]", text("Bern")),
            ("address[key]", text("Bern")),
            ("note.address.city", text("Bern")),
            ("this.marks[0]", none()),
            ("file.properties.status", text("open")),
            ("file.properties[\"address\"].city", text("Bern")),
            ("events[1].endTime", text("11:00")),
            ("events.map(value.endTime).join(\" \")", text("10:00 11:00")),
            ("address.country", none()),
            ("address.country.code", none()),
            ("missing.city", none()),
            ("missing[\"city\"]", none()),
            // On an object a field wins over that of a value.
            ("address.year", text("old")),
            ("address.length", text("long")),
            ("address.month", none()),
            ("none.length", none()),
            // On other values they keep their meaning.
            ("status.length", number(4)),
            ("marks.length", number(2)),
            ("marks[\"length\"]", number(2)),
            ("due.year", number(2026)),
            ("missing.year", none()),
        ],
    );
    assert_cases(
        &conn,
        "Empty.md",
        &[("address.city", none()), ("marks[0]", none())],
    );
}

#[test]
fn keys_values_and_is_empty_work_on_an_object() {
    let (_dir, conn) = nested();
    let checkbox = |value: bool| cell("checkbox", json!(value));
    assert_cases(
        &conn,
        NOTE,
        &[
            ("events[0].keys()", cell("list", json!(["endTime"]))),
            ("events[0].values()", cell("list", json!(["10:00"]))),
            ("address.isEmpty()", checkbox(false)),
            ("none.isEmpty()", checkbox(true)),
            ("none.keys()", cell("list", json!([]))),
            (
                "file.properties.keys().contains(\"status\")",
                checkbox(true),
            ),
            ("missing.keys()", BaseCell::default()),
            ("missing.values()", BaseCell::default()),
        ],
    );
}

#[test]
fn access_a_value_does_not_have_is_an_error_that_names_it() {
    let (_dir, conn) = nested();
    for (expression, wanted) in [
        ("status.size", "unknown field `size`"),
        ("status[\"size\"]", "unknown field `size`"),
        ("marks.city", "unknown field `city`"),
        ("events.map(value.endTime.hours)", "unknown field `hours`"),
        ("status.year", "`year` is not available on a string"),
        (
            "address.city.length.length",
            "`length` is not available on a number",
        ),
        (
            "status[0]",
            "`[…]` with a number is not available on a string",
        ),
        (
            "address[0]",
            "`[…]` with a number is not available on a object",
        ),
        ("status.keys()", "`keys` is not available on a string"),
        ("marks.values()", "`values` is not available on a list"),
        ("marks.year", "`year` is not available on a list"),
    ] {
        let cell = evaluated(&conn, NOTE, expression);
        assert_eq!(cell.kind.as_deref(), Some("error"), "{expression}");
        assert_eq!(cell.value, json!(wanted), "{expression}");
    }
}

#[test]
fn a_misspelled_field_in_a_filter_names_the_note() {
    let (_dir, conn) = nested();
    let source = "views:\n  - type: table\n    filters: status.sise == 1\n";

    let error = query_now(&conn, source, None).unwrap_err();

    assert!(error.contains("unknown field `sise`"), "{error}");
    assert!(error.contains(NOTE), "{error}");
}
