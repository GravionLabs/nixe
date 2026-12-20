//! Links resolve from the note that holds them (#1610): relative paths, the sibling of a Markdown
//! link, the nearest of several notes, and the rename rewrite that relies on it.

use std::fs;
use std::path::Path;

use rusqlite::Connection;

use super::*;
use crate::test_dir::TestDir;

fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// A scratch directory with the vault in `vault/` and the index next to it.
fn setup(name: &str) -> (TestDir, Connection) {
    let base = TestDir::new(&format!("nixe-index-resolve-{name}-"));
    fs::create_dir_all(base.join("vault")).unwrap();
    let conn = open(&base.join("index/v.sqlite")).unwrap();
    (base, conn)
}

fn run(conn: &mut Connection, root: &Path) {
    scan(conn, root, |_| {}).unwrap();
}

/// `(kind, target, resolved)` of each link of `path`.
fn resolved_links(conn: &Connection, path: &str) -> Vec<(String, String, Option<String>)> {
    read::note_meta(conn, path)
        .unwrap()
        .unwrap()
        .links
        .into_iter()
        .map(|l| (l.kind, l.target, l.resolved))
        .collect()
}

#[test]
fn links_resolve_from_their_note_in_the_fixture_vault() {
    let (_base, mut conn) = setup("fixture");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault");
    run(&mut conn, &root);
    let row = |kind: &str, target: &str, to: &str| {
        (kind.to_string(), target.to_string(), Some(to.to_string()))
    };
    assert_eq!(
        resolved_links(&conn, "folder/Relative.md"),
        [
            row("link", "./Twin", "folder/Twin.md"),
            row("link", "../Note", "Note.md"),
            row("link", "Note", "Note.md"),
            row("link", "Twin", "folder/Twin.md"),
            row("markdown", "Note.md", "folder/Note.md"),
            row("markdown", "/Note.md", "Note.md"),
            row("markdown", "../Note.md", "Note.md"),
            row("markdown", "./Deep.md", "folder/Deep.md"),
        ]
    );
    // From the root both twins are one folder away: no nearest, no target.
    let twin = resolved_links(&conn, "Index.md")
        .into_iter()
        .find(|(_, t, _)| t == "Twin")
        .unwrap();
    assert_eq!(twin.2, None);
    assert_eq!(
        read::referrers(&conn, &["folder/Note.md".to_string()]).unwrap(),
        ["folder/Relative.md"]
    );
}

#[test]
fn a_relative_wikilink_has_a_resolved_row_and_a_referrer() {
    let (base, mut conn) = setup("relative");
    let root = base.join("vault");
    write(&root, "d/a.md", "[[../x/y/New#H|x]] [m](../x/y/New.md)");
    write(&root, "x/y/New.md", "# H");
    run(&mut conn, &root);
    let got = resolved_links(&conn, "d/a.md");
    assert!(
        got.iter()
            .all(|(_, _, r)| r.as_deref() == Some("x/y/New.md")),
        "{got:?}"
    );
    assert_eq!(
        read::referrers(&conn, &["x/y/New.md".to_string()]).unwrap(),
        ["d/a.md"]
    );
    // A moved source resolves from its new folder: `../x/y/New` now names nothing.
    fs::create_dir_all(root.join("p/q")).unwrap();
    fs::rename(root.join("d/a.md"), root.join("p/q/a.md")).unwrap();
    run(&mut conn, &root);
    let got = resolved_links(&conn, "p/q/a.md");
    assert!(got.iter().all(|(_, _, r)| r.is_none()), "{got:?}");
}

#[test]
fn a_relative_link_is_rewritten_on_every_rename() {
    let (base, mut conn) = setup("rename-twice");
    let root = base.join("vault");
    write(
        &root,
        ".nixe/config.json",
        r#"{"newNotes":{"linkFormat":"relative"}}"#,
    );
    write(&root, "d/a.md", "[[Old#H|x]] [m](../Old.md)\n");
    write(&root, "Old.md", "# H\n");
    run(&mut conn, &root);
    let rename = |conn: &Connection, from: &str, to: &str| {
        fs::create_dir_all(root.join(to).parent().unwrap()).unwrap();
        crate::vault::relink::rename_with_links(&root, &root.join(from), &root.join(to), |t| {
            read::referrers(conn, t).ok()
        })
        .unwrap()
    };
    let changes = rename(&conn, "Old.md", "x/y/New.md");
    assert!(changes.iter().any(|c| c.path == "d/a.md"), "{changes:?}");
    assert_eq!(
        fs::read_to_string(root.join("d/a.md")).unwrap(),
        "[[../x/y/New#H|x]] [m](../x/y/New.md)\n"
    );
    run(&mut conn, &root);
    let changes = rename(&conn, "x/y/New.md", "z/Last.md");
    assert!(changes.iter().any(|c| c.path == "d/a.md"), "{changes:?}");
    assert_eq!(
        fs::read_to_string(root.join("d/a.md")).unwrap(),
        "[[../z/Last#H|x]] [m](../z/Last.md)\n"
    );
}
