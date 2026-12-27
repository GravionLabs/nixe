use super::*;
use crate::workspace::test_support::{temp_dir, two_roots, write, NONE};
use crate::workspace::{load, save, slashes};

#[test]
fn an_equal_note_name_resolves_inside_its_own_root() {
    let (_base, a, b, ws) = two_roots("equal");
    let links = WorkspaceLinks::new(&ws);
    let (pa, pb) = (slashes(&a), slashes(&b));
    let hit = |from: &str, target: &str| links.resolve(from, target);
    let at = |root: &str, path: &str| {
        Some(ResolvedLink {
            root: root.to_string(),
            path: path.to_string(),
        })
    };
    assert_eq!(hit(&pa, "Todo"), at(&pa, "Todo.md"));
    assert_eq!(hit(&pb, "Todo"), at(&pb, "Todo.md"));
    assert_eq!(hit(&pa, "Ideas"), at(&pa, "sub/Ideas.md"));
    assert_eq!(hit(&pb, "Ideas"), at(&pb, "Ideas.md"));
    // A note of the other root is not found without a prefix.
    assert_eq!(hit(&pa, "OnlyB"), None);
    assert_eq!(hit(&pb, "OnlyA"), None);
}

#[test]
fn a_renamed_root_resolves_under_the_new_name_only_and_keeps_it_when_saved() {
    let (_base, a, b, mut ws) = two_roots("rename");
    let (pa, pb) = (slashes(&a), slashes(&b));
    assert_eq!(ws.rename_root(&pb, "  Books ").unwrap(), "Books");
    let links = WorkspaceLinks::new(&ws);
    let at = Some(ResolvedLink {
        root: pb.clone(),
        path: "Todo.md".to_string(),
    });
    assert_eq!(links.resolve(&pa, "Books:Todo"), at);
    assert_eq!(links.resolve(&pa, "beta:Todo"), None);
    // The new name survives save and load, and differs from the folder name.
    let app = temp_dir("rename-app");
    ws.name = "Mine".to_string();
    save(&app, &ws).unwrap();
    let loaded = load(&app, "Mine", &NONE).unwrap();
    assert_eq!(loaded.roots[1].name, "Books");
    assert_eq!(loaded, ws);
}

#[test]
fn a_root_prefix_reaches_a_note_of_another_root() {
    let (_base, a, b, ws) = two_roots("prefix");
    let links = WorkspaceLinks::new(&ws);
    let (pa, pb) = (slashes(&a), slashes(&b));
    let at = |root: &str, path: &str| {
        Some(ResolvedLink {
            root: root.to_string(),
            path: path.to_string(),
        })
    };
    assert_eq!(links.resolve(&pa, "beta:Todo"), at(&pb, "Todo.md"));
    assert_eq!(links.resolve(&pb, "alpha:Todo"), at(&pa, "Todo.md"));
    assert_eq!(
        links.resolve(&pb, "Alpha:sub/Ideas#Heading"),
        at(&pa, "sub/Ideas.md")
    );
    assert_eq!(links.resolve(&pa, "alpha:Todo"), at(&pa, "Todo.md"));
    assert_eq!(links.resolve(&pa, "beta:OnlyA"), None);
    // A colon that names no root belongs to the note name. No file name on Windows has one.
    write(&a, "Re: plan.md", "x");
    let links = WorkspaceLinks::new(&ws);
    let plan = at(&pa, "Re: plan.md").filter(|_| cfg!(unix));
    assert_eq!(links.resolve(&pa, "Re: plan"), plan);
}

#[test]
fn a_root_prefix_reaches_a_book_of_another_root() {
    let (_dir, a, b, ws) = two_roots("prefix-book");
    write(&b, "Shelf/Novel.epub", "x");
    let links = WorkspaceLinks::new(&ws);
    let (pa, pb) = (slashes(&a), slashes(&b));
    let hit = Some(ResolvedLink {
        root: pb.clone(),
        path: "Shelf/Novel.epub".to_string(),
    });
    assert_eq!(links.resolve(&pa, "beta:Novel.epub"), hit);
    assert_eq!(links.resolve(&pa, "beta:Shelf/Novel.epub"), hit);
    assert_eq!(links.resolve(&pb, "Novel.epub"), hit);
}
