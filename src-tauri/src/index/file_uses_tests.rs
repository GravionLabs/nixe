//! Links that use a file besides wikilinks: Markdown images and links, HTML `img`/`a` (#1613).

use std::path::Path;

use super::tests::{run, setup, write};
use super::*;

#[test]
fn markdown_and_html_links_to_files_count_as_uses() {
    let (root, mut conn) = setup("file-uses");
    write(&root, "A.md", "![](assets/pic.png)");
    write(&root, "assets/pic.png", "x");
    run(&mut conn, &root);
    let report = health::plain_report(&conn).unwrap();
    assert!(report.unused_attachments.is_empty(), "{report:?}");
    let backlinks = read::backlinks(&conn, "assets/pic.png").unwrap();
    assert_eq!(backlinks.len(), 1);
    assert_eq!(backlinks[0].source, "A.md");
}

#[test]
fn every_link_form_of_the_fixture_vault_uses_its_file() {
    let base = crate::test_dir::TestDir::new("nixe-index-file-uses-fixtures-");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault");
    let mut conn = open(&base.join("v.sqlite")).unwrap();
    run(&mut conn, &root);
    let report = health::plain_report(&conn).unwrap();
    assert!(
        report.unused_attachments.is_empty(),
        "{:?}",
        report.unused_attachments
    );
    assert!(
        report
            .broken_links
            .iter()
            .all(|l| l.source != "Attachments.md"),
        "{:?}",
        report.broken_links
    );
}

#[test]
fn a_link_to_a_file_resolves_again_when_the_file_appears() {
    let (root, mut conn) = setup("file-uses-later");
    write(&root, "dir/A.md", "<img src=\"pic.png\">");
    run(&mut conn, &root);
    let broken = health::plain_report(&conn).unwrap().broken_links;
    assert_eq!(broken.len(), 1);
    assert_eq!(broken[0].target, "pic.png");
    write(&root, "dir/pic.png", "x");
    run(&mut conn, &root);
    let report = health::plain_report(&conn).unwrap();
    assert!(report.broken_links.is_empty(), "{report:?}");
    assert!(report.unused_attachments.is_empty(), "{report:?}");
}
