use super::*;
use crate::test_dir::TestDir;

fn tmp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-highlights-{name}-"))
}

fn epub(quote: &str, comment: &str) -> NewHighlight {
    NewHighlight {
        kind: Some(Kind::Epub),
        root: "Books".into(),
        path: "a/b.epub".into(),
        cfi: Some("epubcfi(/6/4[chap01]!/4/2[p:1],/1:0,/1:12)".into()),
        quote: quote.into(),
        comment: comment.into(),
        ..Default::default()
    }
}

fn link(path: &str, url: &str) -> NewHighlight {
    NewHighlight {
        kind: Some(Kind::Link),
        root: "Notes".into(),
        path: path.into(),
        url: Some(url.into()),
        prefix: Some("before ".into()),
        suffix: Some(" after".into()),
        quote: "the quote".into(),
        ..Default::default()
    }
}

/// Highlights of the same second are listed in the order of their ids.
fn sorted(mut list: Vec<Highlight>) -> Vec<Highlight> {
    list.sort_by(|a, b| a.id.cmp(&b.id));
    list
}

fn files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn a_highlight_reads_back_the_same() {
    let vault = tmp("round");
    let quote = "First line: \"quoted\"\n\n  indented: with 'colons'\n> nested";
    let comment = "A comment\nover: two lines\n\n> and a quote of its own";
    let added = add(&vault, epub(quote, comment)).unwrap();
    assert!(valid_id(&added.id), "{}", added.id);
    assert_eq!(added.quote, quote);
    assert_eq!(added.comment, comment);
    assert_eq!(get(&vault, &added.id).unwrap(), Some(added.clone()));
    assert_eq!(list(&vault, "Books", "a/b.epub", None), vec![added.clone()]);
    let dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
    assert!(dir
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with("b.epub-"));
    assert_eq!(files(&dir), vec![format!("{}.md", added.id)]);
    let text = fs::read_to_string(dir.join(format!("{}.md", added.id))).unwrap();
    assert!(
        text.starts_with("---\ntype: highlight\nkind: epub\n"),
        "{text}"
    );
    assert!(text.contains("\n> First line"), "{text}");
    assert!(!text.contains("url:") && !text.contains("page:"), "{text}");
}

#[test]
fn frontmatter_values_with_quotes_colons_and_newlines_read_back() {
    let vault = tmp("yaml");
    let mut new = link("Links/a: \"b\".md", "https://example.com/a?b=c#d");
    new.root = "My: Root".into();
    new.prefix = Some("ends with: \n".into());
    new.suffix = Some(" '#start' - [x]".into());
    let pdf = NewHighlight {
        kind: Some(Kind::Pdf),
        root: "Papers".into(),
        path: "doc.pdf".into(),
        page: Some(3),
        prefix: Some("---".into()),
        suffix: None,
        quote: "q".into(),
        ..Default::default()
    };
    for new in [new, pdf] {
        let added = add(&vault, new).unwrap();
        assert_eq!(get(&vault, &added.id).unwrap(), Some(added));
    }
}

#[test]
fn a_highlight_without_its_anchor_or_quote_is_refused() {
    let vault = tmp("refuse");
    let mut no_cfi = epub("q", "");
    no_cfi.cfi = None;
    let mut no_url = link("a.md", "x");
    no_url.url = Some(" ".into());
    let no_page = NewHighlight {
        kind: Some(Kind::Pdf),
        root: "P".into(),
        path: "a.pdf".into(),
        page: Some(0),
        quote: "q".into(),
        ..Default::default()
    };
    let mut no_kind = epub("q", "");
    no_kind.kind = None;
    let mut no_path = epub("q", "");
    no_path.path = " ".into();
    let big = epub(&"x".repeat(MAX_BYTES), "");
    for new in [
        no_cfi,
        no_url,
        no_page,
        no_kind,
        no_path,
        epub(" \n", ""),
        big,
    ] {
        assert!(add(&vault, new.clone()).is_err(), "{new:?}");
    }
    assert!(!vault.join(".nixe").exists());
}

#[test]
fn set_comment_and_remove_touch_only_the_named_highlight() {
    let vault = tmp("edit");
    let a = add(&vault, epub("a", "old")).unwrap();
    let b = add(&vault, epub("b", "")).unwrap();
    let changed = set_comment(&vault, &a.id, "new\ncomment\n").unwrap();
    assert_eq!(changed.comment, "new\ncomment");
    assert_eq!(get(&vault, &a.id).unwrap(), Some(changed.clone()));
    assert_eq!(get(&vault, &b.id).unwrap(), Some(b.clone()));
    let cleared = set_comment(&vault, &a.id, "").unwrap();
    assert_eq!(get(&vault, &a.id).unwrap().unwrap().comment, "");
    assert_eq!(cleared.quote, "a");
    remove(&vault, &a.id).unwrap();
    assert_eq!(get(&vault, &a.id).unwrap(), None);
    assert_eq!(list(&vault, "Books", "a/b.epub", None), vec![b.clone()]);
    assert!(remove(&vault, &a.id).is_err());
    assert!(set_comment(&vault, &a.id, "x").is_err());
    remove(&vault, &b.id).unwrap();
    assert!(folders(&vault).is_empty(), "the empty folder is removed");
}

#[test]
fn add_never_overwrites_and_leaves_no_temp_file() {
    let vault = tmp("new");
    let dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
    fs::create_dir_all(&dir).unwrap();
    let target = dir.join("20260101T000000Z-abcdef.md");
    fs::write(&target, "mine").unwrap();
    let err = write_atomic(&target, "other", false).unwrap_err();
    assert_eq!(err.kind(), ErrorKind::AlreadyExists);
    assert_eq!(fs::read_to_string(&target).unwrap(), "mine");
    let ids: Vec<_> = (0..5)
        .map(|i| add(&vault, epub(&format!("q{i}"), "")).unwrap().id)
        .collect();
    let mut unique = ids.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), 5, "{ids:?}");
    assert!(files(&dir).iter().all(|f| !f.starts_with('.')));
    assert_eq!(files(&dir).len(), 6);
}

#[test]
fn a_damaged_file_stays_and_is_skipped() {
    let vault = tmp("damaged");
    let good = add(&vault, epub("good", "")).unwrap();
    let dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
    let text = fs::read_to_string(dir.join(format!("{}.md", good.id))).unwrap();
    let conflict = text.replace(
        "> good\n",
        "<<<<<<< HEAD\n> good\n=======\n> other\n>>>>>>> theirs\n",
    );
    let damaged = [
        "".to_string(),
        "no frontmatter".into(),
        "---\ntype: highlight\nkind: epub\n".into(),
        "---\n: : :\n---\n> q\n".into(),
        text.replace("type: highlight", "type: note"),
        text.replace("kind: epub", "kind: video"),
        text.replace("> good\n", ""),
        text.replace("cfi:", "cfx:"),
        conflict,
    ];
    let mut names = Vec::new();
    for (i, bad) in damaged.iter().enumerate() {
        let name = format!("2026010{}T000000Z-00000{i}.md", i % 9 + 1);
        fs::write(dir.join(&name), bad).unwrap();
        names.push(name);
    }
    fs::write(dir.join("20260101T000000Z-ffffff.md"), [0xff, 0xfe, 0]).unwrap();
    fs::write(dir.join("not-an-id.md"), &text).unwrap();
    fs::create_dir(dir.join("20260101T000000Z-eeeeee.md")).unwrap();
    assert_eq!(list(&vault, "Books", "a/b.epub", None), vec![good.clone()]);
    for name in &names {
        assert!(dir.join(name).exists(), "{name} is left on disk");
        let id = name.trim_end_matches(".md");
        assert_eq!(get(&vault, id).unwrap(), None, "{name}");
        assert!(set_comment(&vault, id, "x").is_err(), "{name}");
    }
    assert_eq!(fs::read_to_string(dir.join(&names[0])).unwrap(), "");
}

#[test]
fn an_id_or_source_cannot_leave_the_folder() {
    let vault = tmp("escape");
    let outside = vault.join(".nixe/x.md");
    fs::create_dir_all(vault.join(".nixe/highlights/a")).unwrap();
    fs::write(&outside, "keep").unwrap();
    for id in [
        "../x",
        "../../x",
        "..",
        "a/20260101T000000Z-abcdef",
        "20260101T000000Z-abcdef/../../x",
        "20260101T000000Z-ABCDEF",
        "20260101T000000Z-abcdef.md",
        "",
    ] {
        assert!(get(&vault, id).is_err(), "{id}");
        assert!(set_comment(&vault, id, "x").is_err(), "{id}");
        assert!(remove(&vault, id).is_err(), "{id}");
    }
    assert_eq!(fs::read_to_string(&outside).unwrap(), "keep");
    for (root, path) in [
        ("..", "../../x"),
        ("V", "../../../etc/passwd"),
        ("a/..", "\\..\\b"),
    ] {
        let mut new = epub("q", "");
        (new.root, new.path) = (root.into(), path.into());
        let added = add(&vault, new).unwrap();
        let file = file_of_id(&vault, &added.id).unwrap().unwrap();
        assert_eq!(file.parent().unwrap().parent().unwrap(), base(&vault));
        assert_eq!(list(&vault, root, path, None), vec![added]);
    }
}

#[test]
fn a_link_highlight_is_found_by_its_url_after_a_move() {
    let vault = tmp("moved");
    let url = "https://example.com/article";
    let old = add(&vault, link("Links/Old name.md", url)).unwrap();
    let other = add(&vault, link("Links/Other.md", "https://example.com/other")).unwrap();
    let mut pdf = link("Links/Old name.md", url);
    pdf.kind = Some(Kind::Pdf);
    pdf.page = Some(1);
    pdf.path = "x.pdf".into();
    add(&vault, pdf).unwrap();
    let new = add(&vault, link("Links/New name.md", url)).unwrap();
    assert_eq!(
        list(&vault, "Notes", "Links/New name.md", None),
        vec![new.clone()]
    );
    assert_eq!(
        list(&vault, "Notes", "Links/New name.md", Some(url)),
        sorted(vec![old, new])
    );
    assert_eq!(
        list(
            &vault,
            "Notes",
            "Links/Other.md",
            Some("https://example.com/other")
        ),
        vec![other]
    );
}

fn pdf(root: &str, path: &str) -> NewHighlight {
    NewHighlight {
        kind: Some(Kind::Pdf),
        root: root.into(),
        path: path.into(),
        page: Some(2),
        quote: "page quote".into(),
        comment: "my comment".into(),
        ..Default::default()
    }
}

#[test]
fn a_renamed_book_takes_its_highlights_along_with_their_ids_and_comments() {
    let vault = tmp("rename");
    let a = add(&vault, epub("a", "kept comment")).unwrap();
    let b = add(&vault, epub("b", "")).unwrap();
    let other_root = add(&vault, pdf("Other", "a/b.epub")).unwrap();
    let old_dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
    assert_eq!(
        rename(&vault, "Books", "a/b.epub", "c/b.epub", false),
        Ok(2)
    );
    assert!(list(&vault, "Books", "a/b.epub", None).is_empty());
    assert!(!old_dir.exists(), "the emptied folder is removed");
    let moved = list(&vault, "Books", "c/b.epub", None);
    let with_path = |h: &Highlight| Highlight {
        path: "c/b.epub".into(),
        ..h.clone()
    };
    assert_eq!(moved, sorted(vec![with_path(&a), with_path(&b)]));
    assert_eq!(get(&vault, &a.id).unwrap(), Some(with_path(&a)));
    assert_eq!(
        list(&vault, "Other", "a/b.epub", None),
        vec![other_root],
        "the same path of another root stays"
    );
    // Back again.
    assert_eq!(
        rename(&vault, "Books", "c/b.epub", "a/b.epub", false),
        Ok(2)
    );
    assert_eq!(list(&vault, "Books", "a/b.epub", None), sorted(vec![a, b]));
    assert_eq!(rename(&vault, "Books", "none.epub", "x.epub", false), Ok(0));
}

#[test]
fn a_renamed_folder_takes_the_highlights_below_it_and_leaves_the_rest() {
    let vault = tmp("rename-folder");
    let book = add(&vault, epub("q", "")).unwrap();
    let paper = add(&vault, pdf("Books", "a/x/doc.pdf")).unwrap();
    let beside = add(&vault, pdf("Books", "ab/doc.pdf")).unwrap();
    let mut note = link("a/Link.md", "https://example.com");
    note.root = "Books".into();
    let link_highlight = add(&vault, note).unwrap();
    let dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
    fs::write(dir.join("20260101T000000Z-000001.md"), "damaged").unwrap();
    assert_eq!(rename(&vault, "Books", "a", "n", true), Ok(2));
    assert_eq!(list(&vault, "Books", "n/b.epub", None).len(), 1);
    assert_eq!(get(&vault, &paper.id).unwrap().unwrap().path, "n/x/doc.pdf");
    assert_eq!(get(&vault, &book.id).unwrap().unwrap().path, "n/b.epub");
    assert_eq!(list(&vault, "Books", "ab/doc.pdf", None), vec![beside]);
    assert_eq!(
        list(&vault, "Books", "a/Link.md", None),
        vec![link_highlight],
        "a link highlight is found by its URL and stays"
    );
    assert!(dir.join("20260101T000000Z-000001.md").exists());
}

#[test]
fn a_rename_never_overwrites_a_highlight_at_the_new_place() {
    let vault = tmp("rename-taken");
    let a = add(&vault, epub("a", "")).unwrap();
    let target = folder_of(&vault, "Books", "c.epub").unwrap();
    fs::create_dir_all(&target).unwrap();
    let taken = target.join(format!("{}.md", a.id));
    fs::write(&taken, "mine").unwrap();
    assert_eq!(rename(&vault, "Books", "a/b.epub", "c.epub", false), Ok(0));
    assert_eq!(fs::read_to_string(&taken).unwrap(), "mine");
    assert_eq!(list(&vault, "Books", "a/b.epub", None), vec![a]);
}

#[test]
fn a_vault_without_highlights_lists_none() {
    assert!(list(&tmp("none"), "V", "a.epub", Some("u")).is_empty());
    assert!(list(Path::new("/nonexistent-nixe"), "V", "a.epub", None).is_empty());
    assert!(list(&tmp("none2"), "", "", None).is_empty());
    assert_eq!(get(&tmp("none3"), "20260101T000000Z-abcdef").unwrap(), None);
}

#[test]
fn two_branches_that_each_add_a_highlight_merge_without_conflict() {
    use git2::{Repository, Signature};
    let dir = tmp("git");
    let (one, two) = (dir.join("one"), dir.join("two"));
    let repo = Repository::init(&one).unwrap();
    let sig = Signature::now("Nixe", "nixe@localhost").unwrap();
    fs::write(one.join("Home.md"), "# Home\n").unwrap();
    add(&one, epub("first", "")).unwrap();
    let mut index = repo.index().unwrap();
    index
        .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
        .unwrap();
    let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "base", &tree, &[])
        .unwrap();
    Repository::clone(one.to_str().unwrap(), &two).unwrap();

    let a = add(&one, epub("from one", "")).unwrap();
    crate::gitsync::commit_all(&one, "one").unwrap();
    let b = add(&two, epub("from two", "a comment")).unwrap();
    crate::gitsync::commit_all(&two, "two").unwrap();

    let repo_two = Repository::open(&two).unwrap();
    repo_two
        .find_remote("origin")
        .unwrap()
        .fetch(&["HEAD:refs/remotes/origin/one"], None, None)
        .unwrap();
    let ours = repo_two.head().unwrap().peel_to_commit().unwrap();
    let theirs = repo_two
        .find_reference("refs/remotes/origin/one")
        .unwrap()
        .peel_to_commit()
        .unwrap();
    let mut merged = repo_two.merge_commits(&ours, &theirs, None).unwrap();
    assert!(!merged.has_conflicts());
    let tree = repo_two
        .find_tree(merged.write_tree_to(&repo_two).unwrap())
        .unwrap();
    let folder = folder_of(&two, "Books", "a/b.epub").unwrap();
    let rel = folder.strip_prefix(&two).unwrap();
    for id in [&a.id, &b.id] {
        assert!(
            tree.get_path(&rel.join(format!("{id}.md"))).is_ok(),
            "{id} in the merge"
        );
    }
    repo_two
        .checkout_tree(
            &repo_two.find_object(tree.id(), None).unwrap(),
            Some(git2::build::CheckoutBuilder::new().force()),
        )
        .unwrap();
    let quotes: Vec<_> = list(&two, "Books", "a/b.epub", None)
        .into_iter()
        .map(|h| h.quote)
        .collect();
    assert_eq!(quotes.len(), 3, "{quotes:?}");
    assert!(quotes.contains(&"from one".to_string()) && quotes.contains(&"from two".to_string()));
}
