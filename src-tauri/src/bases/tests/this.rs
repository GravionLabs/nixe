//! `this`, and the links it is compared with.

use super::*;
use rusqlite::Connection;

/// A vault with a note and a base that both are linked to, for `this`.
fn this_vault() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-this-");
    let vault = dir.join("vault");
    fs::create_dir_all(vault.join("people")).unwrap();
    fs::write(
        vault.join("people/Ann.md"),
        "---\nrole: author\nmin: 4\ntags: [person]\n---\n![[Shelf.base]]\n",
    )
    .unwrap();
    fs::write(
        vault.join("Dune.md"),
        "---\nauthor: \"[[Ann]]\"\neditors: [\"[[Ann|A.]]\", Bo]\nrating: 5\n---\nBy [[Ann]].\n",
    )
    .unwrap();
    fs::write(
        vault.join("Emma.md"),
        "---\nauthor: Ann\neditors: Ann\nrating: 3\n---\nNo link.\n",
    )
    .unwrap();
    fs::write(vault.join("Shelf.base"), "views:\n  - type: table\n").unwrap();
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

/// The notes `filter` keeps when `this` is the file at `this`.
fn kept_for(conn: &Connection, this: Option<&str>, filter: &str) -> Vec<String> {
    let source = format!(
        "views:\n  - type: table\n    filters: '{}'\n",
        filter.replace('\'', "''")
    );
    query(conn, &source, None, None, this, 0)
        .unwrap()
        .rows
        .into_iter()
        .map(|row| row.path)
        .collect()
}

#[test]
fn this_is_the_embedding_note() {
    let (_dir, conn) = this_vault();
    let ann = Some("people/Ann.md");
    for (filter, wanted) in [
        ("file.hasLink(this.file)", vec!["Dune.md"]),
        ("file.hasLink(this)", vec!["Dune.md"]),
        ("author == this", vec!["Dune.md"]),
        (
            "this != author",
            vec!["Emma.md", "Shelf.base", "people/Ann.md"],
        ),
        ("editors.contains(this)", vec!["Dune.md"]),
        ("editors.containsAny(this.file)", vec!["Dune.md"]),
        ("file.name == this.file.name", vec!["people/Ann.md"]),
        ("file.folder == this.file.folder", vec!["people/Ann.md"]),
        ("rating >= this.min", vec!["Dune.md"]),
        (
            "rating >= this[\"min\"] && this.note.role == \"author\"",
            vec!["Dune.md"],
        ),
        (
            "this.file.hasTag(\"person\") && file.name == \"Emma.md\"",
            vec!["Emma.md"],
        ),
        // Ann embeds the base, which is a row like the notes.
        ("this.file.hasLink(file.name)", vec!["Shelf.base"]),
        ("file.ext == \"base\"", vec!["Shelf.base"]),
    ] {
        let mut kept = kept_for(&conn, ann, filter);
        kept.sort();
        let mut wanted: Vec<String> = wanted.into_iter().map(String::from).collect();
        wanted.sort();
        assert_eq!(kept, wanted, "{filter}");
    }
}

#[test]
fn this_of_a_base_opened_directly_is_the_base_file() {
    let (_dir, conn) = this_vault();
    let source = r#"
formulas:
  me: this
  where: this.file.path + " " + this.file.basename + " " + this.file.ext
  back: this.file.backlinks
  none: this.role
views:
  - type: table
    filters: file.name == "Dune.md"
    order: [formula.me, formula.where, formula.back, formula.none]
"#;
    let result = query(&conn, source, None, None, Some("Shelf.base"), 0).unwrap();
    let cells = &result.rows[0].cells;
    assert_eq!(
        cells[0],
        cell(
            "link",
            json!({"text": "Shelf", "path": "Shelf.base", "url": null})
        )
    );
    assert_eq!(cells[1], cell("text", json!("Shelf.base Shelf base")));
    assert_eq!(cells[2], cell("list", json!(["people/Ann.md"])));
    assert_eq!(cells[3], BaseCell::default());
}

#[test]
fn this_without_a_file_has_no_value_and_a_file_not_indexed_yet_has_its_path() {
    let (_dir, conn) = this_vault();
    assert!(kept_for(&conn, None, "file.hasLink(this.file)").is_empty());
    assert!(kept_for(&conn, None, "this.file.name || this.min").is_empty());
    assert_eq!(
        kept_for(
            &conn,
            Some("new/Draft.md"),
            "file.name == \"Dune.md\" && this.file.folder == \"new\" && !this.min"
        ),
        ["Dune.md"]
    );
}

/// `file.links`, `file.backlinks` and wikilink properties equal links to the same file (#1615).
#[test]
fn links_of_fields_and_properties_equal_links_to_the_same_file() {
    let (_dir, conn) = this_vault();
    for (filter, wanted) in [
        ("file.links.contains(this.file)", vec!["Dune.md"]),
        ("file.links.containsAny(this)", vec!["Dune.md"]),
        ("file.links.contains(link(\"Ann\"))", vec!["Dune.md"]),
        (
            "file.backlinks.contains(link(\"Dune\"))",
            vec!["people/Ann.md"],
        ),
        ("editors.contains(link(\"Ann\"))", vec!["Dune.md"]),
        ("author == link(\"people/Ann.md\")", vec!["Dune.md"]),
        ("[link(\"Ann\")] == file.links", vec!["Dune.md"]),
        // A plain text is no wikilink, so it names no file.
        ("author.contains(link(\"Bo\"))", vec![]),
        // The texts of the fields still compare as before.
        ("file.links.contains(\"people/Ann.md\")", vec!["Dune.md"]),
        ("file.links.contains(\"[[Ann]]\")", vec!["Dune.md"]),
        (
            "file.links.join(\"\") == \"people/Ann.md\"",
            vec!["Dune.md"],
        ),
        // Another link does not equal a plain text.
        ("this.file == \"people/Ann.md\"", vec![]),
    ] {
        let mut kept = kept_for(&conn, Some("people/Ann.md"), filter);
        kept.sort();
        assert_eq!(kept, wanted, "{filter}");
    }
}

#[test]
fn a_link_of_a_field_to_no_file_equals_a_link_written_the_same_way() {
    let (_dir, conn) = library();
    assert_matches(
        &conn,
        &[
            ("file.links.contains(link(\"ghost\"))", &[DUNE]),
            ("file.links.contains(\"ghost\")", &[]),
        ],
    );
}
