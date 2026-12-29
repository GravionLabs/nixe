//! `image()`: what names an image is what names a cover, but a color.

use super::*;
use crate::bases::BaseCover;

/// `notes/a.md` with the properties `cover` and `missing`, beside images and other files.
fn pictures() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-image-");
    let vault = dir.join("vault");
    fs::create_dir_all(vault.join("notes/img")).unwrap();
    fs::create_dir_all(vault.join("art")).unwrap();
    for file in [
        "root.svg",
        "notes/img/near.png",
        "art/Far Away.JPG",
        "paper.pdf",
    ] {
        fs::write(vault.join(file), "x").unwrap();
    }
    fs::write(dir.join("outside.png"), "x").unwrap();
    fs::write(
        vault.join("notes/a.md"),
        "---\ncover: img/near.png\nlinked: '[[Far Away.JPG|300]]'\n---\n",
    )
    .unwrap();
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

/// The result of a view of the formula `x` on the note alone.
fn formula(conn: &Connection, expression: &str, keys: &str) -> BaseResult {
    let source = format!(
        "formulas:\n  x: {}\nfilters: file.path == \"notes/a.md\"\nviews:\n  - type: table\n{keys}    order: [formula.x]\n",
        json!(expression)
    );
    query_now(conn, &source, None).unwrap()
}

fn value(conn: &Connection, expression: &str) -> BaseCell {
    formula(conn, expression, "").rows[0].cells[0].clone()
}

fn path(text: &str) -> BaseCell {
    cell(
        "image",
        json!({ "text": text, "image": { "type": "path", "value": text } }),
    )
}

fn url(text: &str) -> BaseCell {
    cell(
        "image",
        json!({ "text": text, "image": { "type": "url", "value": text } }),
    )
}

fn nothing(source: &str) -> BaseCell {
    cell("image", json!({ "text": source, "image": null }))
}

#[test]
fn an_image_is_named_by_a_path_a_link_or_a_web_address() {
    let (_dir, conn) = pictures();
    for (expression, wanted) in [
        ("image(\"img/near.png\")", path("notes/img/near.png")),
        ("image(cover)", path("notes/img/near.png")),
        ("image(linked)", path("art/Far Away.JPG")),
        ("image(\"/root.svg\")", path("root.svg")),
        ("image(\"../root.svg\")", path("root.svg")),
        ("image(link(\"near.png\"))", path("notes/img/near.png")),
        (
            "image(\"https://example.com/a.png\")",
            url("https://example.com/a.png"),
        ),
        (
            "image(link(\"http://example.com/b\"))",
            url("http://example.com/b"),
        ),
        ("image(image(cover))", path("notes/img/near.png")),
        ("image(nothing)", BaseCell::default()),
    ] {
        assert_eq!(value(&conn, expression), wanted, "{expression}");
    }
}

#[test]
fn what_names_no_image_keeps_its_source_and_nothing_to_load() {
    let (_dir, conn) = pictures();
    for (expression, source) in [
        (
            "image(\"data:image/png;base64,AA==\")",
            "data:image/png;base64,AA==",
        ),
        ("image(\"../../outside.png\")", "../../outside.png"),
        ("image(\"#ff8800\")", "#ff8800"),
        ("image(\"paper.pdf\")", "paper.pdf"),
        ("image(\"gone.png\")", "gone.png"),
        ("image(\"javascript:alert(1)\")", "javascript:alert(1)"),
        ("image(\"\")", ""),
        ("image(link(\"paper.pdf\"))", "[[paper.pdf]]"),
        (
            "image(link(\"mailto:a@example.com\"))",
            "[[mailto:a@example.com]]",
        ),
    ] {
        assert_eq!(value(&conn, expression), nothing(source), "{expression}");
    }
    let error = value(&conn, "image(3)");
    assert_eq!(
        error,
        cell(
            "error",
            json!("`image` takes a text or a link, found a number")
        )
    );
}

#[test]
fn an_image_is_its_own_type_and_its_path_wherever_it_is_a_text() {
    let (_dir, conn) = pictures();
    for (expression, wanted) in [
        (
            "image(cover).isType(\"image\")",
            cell("checkbox", json!(true)),
        ),
        (
            "image(cover).isType(\"string\")",
            cell("checkbox", json!(false)),
        ),
        (
            "image(cover).toString()",
            cell("text", json!("notes/img/near.png")),
        ),
        (
            "image(\"gone.png\").toString()",
            cell("text", json!("gone.png")),
        ),
        (
            "image(cover) == image(\"/notes/img/near.png\")",
            cell("checkbox", json!(true)),
        ),
        ("if(image(\"\"), 1, 2)", cell("number", json!(2))),
        (
            "[image(\"root.svg\"), \"b\", image(linked), image(cover), image(\"/root.svg\")].sort().unique()",
            cell(
                "list",
                json!(["art/Far Away.JPG", "b", "notes/img/near.png", "root.svg"]),
            ),
        ),
    ] {
        assert_eq!(value(&conn, expression), wanted, "{expression}");
    }
    let grouped = formula(
        &conn,
        "image(cover)",
        "    groupBy:\n      property: formula.x\n",
    );
    assert_eq!(
        grouped.grouping.unwrap().groups[0].value,
        path("notes/img/near.png")
    );
}

#[test]
fn an_image_formula_is_the_image_of_cards_and_of_a_kanban_view() {
    let (_dir, conn) = pictures();
    let near = Some(BaseCover::Path("notes/img/near.png".into()));
    for kind in ["cards", "kanban"] {
        for (expression, wanted) in [("image(cover)", &near), ("image(\"#ff8800\")", &None)] {
            let source = format!(
                "formulas:\n  x: {}\nfilters: file.path == \"notes/a.md\"\nviews:\n  - type: {kind}\n    image: formula.x\n",
                json!(expression)
            );
            let result = query_now(&conn, &source, None).unwrap();
            assert_eq!(&result.rows[0].cover, wanted, "{kind} {expression}");
        }
    }
}

#[test]
fn a_cover_can_come_from_a_formula_with_a_link() {
    let (_dir, conn) = covers(&[("a", "root")]);
    let base = |formula: &str| {
        format!("formulas:\n  c: '{formula}'\nviews:\n  - type: cards\n    image: formula.c\n")
    };
    let cover = |formula: &str| {
        let result = query_now(&conn, &base(formula), None).unwrap();
        result
            .rows
            .iter()
            .find(|r| r.path == "notes/a.md")
            .unwrap()
            .cover
            .clone()
    };
    let root = Some(BaseCover::Path("root.svg".into()));
    assert_eq!(cover("cover + \".svg\""), root);
    assert_eq!(cover("link(\"root.svg\")"), root);
    assert_eq!(
        cover("link(\"https://example.com/c.png\")"),
        Some(BaseCover::Url("https://example.com/c.png".into()))
    );
    assert_eq!(cover("link(\"mailto:a@example.com\")"), None);
    assert_eq!(cover("link(\"a\")"), None);
    // A formula that fails leaves the card without a cover.
    assert_eq!(cover("cover.abs()"), None);
}
