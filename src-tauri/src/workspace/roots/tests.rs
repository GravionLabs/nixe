use std::path::Path;

use crate::workspace::test_support::{temp_dir, two_roots, write, NONE};
use crate::workspace::{detect_kind, slashes, RootKind, Workspace};

#[test]
fn detects_the_kind_of_each_root() {
    let base = temp_dir("kinds");
    write(&base.join("vault"), ".obsidian/app.json", "{}");
    write(&base.join("wiki"), ".order", "Home\n");
    write(&base.join("wiki2"), ".attachments/a.png", "x");
    write(&base.join("plain"), "a.md", "x");
    assert_eq!(detect_kind(&base.join("vault")), RootKind::Obsidian);
    assert_eq!(detect_kind(&base.join("wiki")), RootKind::Wiki);
    assert_eq!(detect_kind(&base.join("wiki2")), RootKind::Wiki);
    assert_eq!(detect_kind(&base.join("plain")), RootKind::Folder);
}

#[test]
fn adds_roots_with_their_kind_and_unique_names() {
    let base = temp_dir("add");
    write(&base.join("x/notes"), "a.md", "x");
    write(&base.join("y/notes/.obsidian"), "app.json", "{}");
    let mut ws = Workspace::new("w").unwrap();
    let first = ws.add_root(&base.join("x/notes"), &NONE).unwrap();
    let second = ws.add_root(&base.join("y/notes"), &NONE).unwrap();
    assert_eq!(
        (first.name.as_str(), first.kind),
        ("notes", RootKind::Folder)
    );
    assert_eq!(
        (second.name.as_str(), second.kind),
        ("notes (2)", RootKind::Obsidian)
    );
    // The same folder twice is one root.
    assert_eq!(ws.add_root(&base.join("x/notes"), &NONE).unwrap(), first);
    assert_eq!(ws.roots.len(), 2);
    assert!(ws.add_root(&base.join("missing"), &NONE).is_err());
    assert!(ws.remove_root(&first.path));
    assert!(!ws.remove_root(&first.path));
}

#[test]
fn an_obsidian_subfolder_is_added_as_its_vault() {
    let base = temp_dir("vault-sub");
    write(&base.join("v"), ".obsidian/app.json", "{}");
    write(&base.join("v/inner"), "a.md", "x");
    let mut ws = Workspace::new("w").unwrap();
    let root = ws.add_root(&base.join("v/inner"), &NONE).unwrap();
    assert_eq!(root.path, slashes(&base.join("v")));
    assert_eq!(root.kind, RootKind::Obsidian);
}

#[test]
fn a_root_name_that_clashes_or_cannot_be_a_link_prefix_is_refused() {
    let (_base, a, b, mut ws) = two_roots("rename-bad");
    let (pa, pb) = (slashes(&a), slashes(&b));
    let other = ws.roots[0].name.clone();
    assert!(ws.rename_root(&pb, &other.to_uppercase()).is_err());
    for bad in ["", "   ", "A:B", "a]b", "a|b", "a#b", "a[b", "a\nb"] {
        assert!(ws.rename_root(&pb, bad).is_err(), "{bad:?}");
    }
    assert!(ws.rename_root("/nowhere", "Fine").is_err());
    assert_eq!(ws.roots[1].name, "beta");
    // The root's own name in another case is no clash.
    assert_eq!(ws.rename_root(&pb, "BETA").unwrap(), "BETA");
    assert_eq!(ws.rename_root(&pa, "alpha").unwrap(), "alpha");
}

#[test]
fn a_variable_without_a_value_on_the_device_is_refused_when_added() {
    let err = Workspace::new("e")
        .unwrap()
        .add_root(Path::new("$Home/x"), &NONE)
        .unwrap_err();
    assert!(err.contains("$Home"), "{err}");
}
