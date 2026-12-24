//! Notes saved between the plan and the writes of the composer (#1832).

use std::fs;
use std::path::Path;

use super::*;
use crate::test_dir::TestDir;

fn disk(notes: &[(&str, &str)]) -> TestDir {
    let root = TestDir::new("nixe-composer-saved-");
    for (path, text) in notes {
        fs::write(root.join(path), text).unwrap();
    }
    root
}

fn get(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap()
}

/// Plans the extraction of the heading on line 1 of `a.md` into `b.md`, lets `save` write
/// notes, then applies the plan.
fn extract_after_a_save(root: &Path, save: &[(&str, &str)]) -> Result<Vec<Change>, String> {
    let at = |p: &str| root.join(p).to_string_lossy().into_owned();
    let what = What::Heading { line: 1 };
    let planned =
        plan_extract_on_disk(root, &at("a.md"), &what, &at("b.md"), false, |_| None).unwrap();
    for (path, text) in save {
        fs::write(root.join(path), text).unwrap();
    }
    apply(root, planned)
}

#[test]
fn extract_keeps_notes_saved_between_read_and_write() {
    let root = disk(&[("a.md", "# H\nx\n# Rest\n"), ("b.md", "b\n")]);
    extract_after_a_save(
        &root,
        &[("a.md", "# H\nx\n# Rest\nsaved\n"), ("b.md", "b saved\n")],
    )
    .unwrap();
    assert_eq!(get(&root, "a.md"), "[[b]]\n# Rest\nsaved\n");
    assert_eq!(get(&root, "b.md"), "b saved\n\n# H\nx\n");
}

#[test]
fn extract_appends_to_a_target_created_meanwhile() {
    let root = disk(&[("a.md", "# H\nx\n")]);
    extract_after_a_save(&root, &[("b.md", "theirs\n")]).unwrap();
    assert_eq!(get(&root, "b.md"), "theirs\n\n# H\nx\n");
}

#[test]
fn extract_skips_a_source_whose_section_was_saved_meanwhile() {
    let root = disk(&[("a.md", "# H\nx\n")]);
    let error = extract_after_a_save(&root, &[("a.md", "# H\nx and more\n")]).unwrap_err();
    assert!(
        error.contains("a.md: changed meanwhile, skipped"),
        "{error}"
    );
    assert_eq!(get(&root, "a.md"), "# H\nx and more\n");
    assert_eq!(get(&root, "b.md"), "# H\nx\n");
}

#[test]
fn merge_keeps_notes_saved_between_read_and_write() {
    let root = disk(&[("a.md", "a\n"), ("b.md", "b\n"), ("c.md", "[[a]]\n")]);
    let at = |p: &str| root.join(p).to_string_lossy().into_owned();
    let planned = plan_merge_on_disk(&root, &at("a.md"), &at("b.md"), |_| None).unwrap();
    fs::write(root.join("a.md"), "a saved\n").unwrap();
    fs::write(root.join("b.md"), "b saved\n").unwrap();
    fs::write(root.join("c.md"), "[[a]] saved\n").unwrap();
    apply(&root, planned).unwrap();
    assert_eq!(get(&root, "b.md"), "b saved\n\na saved\n");
    assert_eq!(get(&root, "c.md"), "[[b]] saved\n");
    assert!(!root.join("a.md").exists());
}

#[test]
fn merge_writes_the_notes_after_one_that_needs_no_write_any_more() {
    let root = disk(&[
        ("a.md", "a\n"),
        ("b.md", "b\n"),
        ("c.md", "[[a]]\n"),
        ("d.md", "[[a]]\n"),
    ]);
    let at = |p: &str| root.join(p).to_string_lossy().into_owned();
    let planned = plan_merge_on_disk(&root, &at("a.md"), &at("b.md"), |_| None).unwrap();
    fs::write(root.join("c.md"), "no link\n").unwrap();
    fs::write(root.join("d.md"), "[[a]] saved\n").unwrap();
    apply(&root, planned).unwrap();
    assert_eq!(get(&root, "c.md"), "no link\n");
    assert_eq!(get(&root, "d.md"), "[[b]] saved\n");
}
