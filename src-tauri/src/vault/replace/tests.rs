use super::*;
use crate::test_dir::TestDir;

fn temp_dir(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-replace-{name}-"))
}

fn opts(find: &str, replace: &str) -> Options {
    Options {
        find: find.into(),
        replace: replace.into(),
        regex: false,
        case_sensitive: false,
        whole_word: false,
    }
}

fn put(root: &Path, path: &str, text: &str) {
    let abs = root.join(path);
    fs::create_dir_all(abs.parent().unwrap()).unwrap();
    fs::write(abs, text).unwrap();
}

fn get(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap()
}

#[test]
fn literal_search_ignores_case_by_default_and_treats_regex_characters_literally() {
    let root = temp_dir("literal");
    put(&root, "a.md", "Foo foo FOO a.c abc");
    assert_eq!(
        apply(&root, &opts("foo", "bar"), &Exclusions::default())
            .unwrap()
            .replacements,
        3
    );
    assert_eq!(get(&root, "a.md"), "bar bar bar a.c abc");
    apply(&root, &opts("a.c", "X"), &Exclusions::default()).unwrap();
    assert_eq!(get(&root, "a.md"), "bar bar bar X abc");
}

#[test]
fn case_sensitive_matches_only_the_exact_case() {
    let root = temp_dir("case");
    put(&root, "a.md", "Foo foo FOO");
    let mut o = opts("foo", "bar");
    o.case_sensitive = true;
    apply(&root, &o, &Exclusions::default()).unwrap();
    assert_eq!(get(&root, "a.md"), "Foo bar FOO");
}

#[test]
fn whole_word_skips_matches_inside_words() {
    let root = temp_dir("word");
    put(&root, "a.md", "cat concat cat.");
    let mut o = opts("cat", "dog");
    o.whole_word = true;
    apply(&root, &o, &Exclusions::default()).unwrap();
    assert_eq!(get(&root, "a.md"), "dog concat dog.");
}

#[test]
fn regex_expands_capture_groups_and_anchors_lines() {
    let root = temp_dir("regex");
    put(&root, "a.md", "TODO: one\nx TODO: two\nTODO: three\n");
    let mut o = opts(r"^TODO: (\w+)", "DONE ($1)");
    o.regex = true;
    let applied = apply(&root, &o, &Exclusions::default()).unwrap();
    assert_eq!(applied.replacements, 2);
    assert_eq!(
        get(&root, "a.md"),
        "DONE (one)\nx TODO: two\nDONE (three)\n"
    );
}

#[test]
fn a_literal_replacement_keeps_dollar_signs() {
    let root = temp_dir("dollar");
    put(&root, "a.md", "price");
    apply(&root, &opts("price", "$1 ${x}"), &Exclusions::default()).unwrap();
    assert_eq!(get(&root, "a.md"), "$1 ${x}");
}

#[test]
fn an_invalid_pattern_or_an_empty_find_changes_nothing() {
    let root = temp_dir("invalid");
    put(&root, "a.md", "(x");
    let mut o = opts("(", "y");
    o.regex = true;
    assert!(apply(&root, &o, &Exclusions::default())
        .unwrap_err()
        .starts_with("invalid pattern"));
    assert!(preview(&root, &opts("", "y")).is_err());
    assert_eq!(get(&root, "a.md"), "(x");
}

#[test]
fn config_and_history_folders_and_other_files_are_never_touched() {
    let root = temp_dir("skipped");
    for p in [
        ".obsidian/a.md",
        ".git/b.md",
        ".trash/c.md",
        "sub/.trash/d.md",
        "e.txt",
        "e.json",
    ] {
        put(&root, p, "foo");
    }
    put(&root, "n.md", "foo");
    let listed: Vec<_> = preview(&root, &opts("foo", "x"))
        .unwrap()
        .into_iter()
        .map(|n| n.path)
        .collect();
    assert_eq!(listed, vec!["n.md"]);
    let applied = apply(&root, &opts("foo", "bar"), &Exclusions::default()).unwrap();
    assert_eq!(applied.paths, vec!["n.md"]);
    for p in [
        ".obsidian/a.md",
        ".git/b.md",
        ".trash/c.md",
        "sub/.trash/d.md",
        "e.txt",
        "e.json",
    ] {
        assert_eq!(get(&root, p), "foo", "{p}");
    }
}

#[test]
fn excluded_notes_and_single_matches_stay() {
    let root = temp_dir("exclude");
    put(&root, "a.md", "foo foo foo");
    put(&root, "b.md", "foo");
    put(&root, "c.md", "foo");
    let excluded = Exclusions {
        notes: vec!["b.md".into()],
        matches: vec![("a.md".into(), 1)],
    };
    let applied = apply(&root, &opts("foo", "bar"), &excluded).unwrap();
    assert_eq!((applied.notes, applied.replacements), (2, 3));
    assert_eq!(get(&root, "a.md"), "bar foo bar");
    assert_eq!(get(&root, "b.md"), "foo");
    assert_eq!(get(&root, "c.md"), "bar");
}

#[test]
fn a_note_whose_matches_are_all_excluded_is_not_written() {
    let root = temp_dir("all-excluded");
    put(&root, "a.md", "foo");
    let excluded = Exclusions {
        notes: vec![],
        matches: vec![("a.md".into(), 0)],
    };
    let applied = apply(&root, &opts("foo", "bar"), &excluded).unwrap();
    assert_eq!((applied.notes, applied.replacements), (0, 0));
    assert_eq!(get(&root, "a.md"), "foo");
}

#[test]
fn preview_shows_each_replacement_as_before_and_after_and_writes_nothing() {
    let root = temp_dir("preview");
    put(&root, "a.md", "one\r\nthe foo and foo\r\nend");
    let result = preview(&root, &opts("foo", "bar")).unwrap();
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].count, 2);
    assert_eq!(
        result[0].replacements,
        vec![
            Replacement {
                index: 0,
                line: 2,
                before: "the foo and foo".into(),
                after: "the bar and foo".into()
            },
            Replacement {
                index: 1,
                line: 2,
                before: "the foo and foo".into(),
                after: "the foo and bar".into()
            },
        ]
    );
    assert_eq!(get(&root, "a.md"), "one\r\nthe foo and foo\r\nend");
}

#[test]
fn preview_indexes_match_the_exclusions_of_apply() {
    let root = temp_dir("indexes");
    put(&root, "a.md", "foo\nfoo\nfoo");
    let shown = preview(&root, &opts("foo", "bar")).unwrap();
    let skip = shown[0].replacements[2].index;
    let excluded = Exclusions {
        notes: vec![],
        matches: vec![("a.md".into(), skip)],
    };
    apply(&root, &opts("foo", "bar"), &excluded).unwrap();
    assert_eq!(get(&root, "a.md"), "bar\nbar\nfoo");
}

#[test]
fn matches_of_multi_line_regexes_and_empty_matches() {
    let root = temp_dir("multi");
    put(&root, "a.md", "a\nb\nc");
    let mut o = opts(r"a\nb", "X");
    o.regex = true;
    let shown = preview(&root, &o).unwrap();
    assert_eq!(shown[0].replacements[0].before, "a\nb");
    assert_eq!(shown[0].replacements[0].after, "X");
    let mut empty = opts("x*", "-");
    empty.regex = true;
    assert!(preview(&root, &empty).unwrap().is_empty());
}

#[test]
fn a_git_vault_is_committed_before_the_replacement() {
    let root = temp_dir("git");
    let repo = git2::Repository::init(&root).unwrap();
    let mut cfg = repo.config().unwrap();
    cfg.set_str("user.name", "T").unwrap();
    cfg.set_str("user.email", "t@example.com").unwrap();
    put(&root, "a.md", "foo");
    let applied =
        apply_with_checkpoint(&root, &opts("foo", "bar"), &Exclusions::default(), None).unwrap();
    assert_eq!(applied.notes, 1);
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    assert!(head.message().unwrap().starts_with("Before replacing"));
    let blob = head
        .tree()
        .unwrap()
        .get_path(Path::new("a.md"))
        .unwrap()
        .to_object(&repo)
        .unwrap();
    assert_eq!(blob.as_blob().unwrap().content(), b"foo");
    assert_eq!(get(&root, "a.md"), "bar");
    // Clean tree: nothing to commit is not an error.
    put(&root, "b.md", "foo");
    git2::Repository::open(&root).unwrap();
    assert!(
        apply_with_checkpoint(&root, &opts("foo", "baz"), &Exclusions::default(), None).is_ok()
    );
}

#[test]
fn a_vault_without_git_is_replaced_without_a_commit() {
    let root = temp_dir("nogit");
    put(&root, "a.md", "foo");
    apply_with_checkpoint(&root, &opts("foo", "bar"), &Exclusions::default(), None).unwrap();
    assert_eq!(get(&root, "a.md"), "bar");
    assert!(!root.join(".git").exists());
}

/// Plans the replacement of "foo", lets `save` write a note, then writes.
fn apply_after_a_save(
    root: &Path,
    excluded: &Exclusions,
    save: (&str, &str),
) -> Result<Applied, String> {
    let o = opts("foo", "bar");
    let re = build(&o).unwrap();
    let planned = plan(root, &re, &o, excluded);
    put(root, save.0, save.1);
    write_planned(root, &re, &o, excluded, planned)
}

#[test]
fn a_note_saved_between_read_and_write_keeps_the_saved_text() {
    let root = temp_dir("saved");
    put(&root, "a.md", "foo");
    put(&root, "b.md", "foo");
    put(&root, "c.md", "foo");
    let excluded = Exclusions::default();
    let applied = apply_after_a_save(&root, &excluded, ("b.md", "foo new foo")).unwrap();
    assert_eq!(get(&root, "b.md"), "bar new bar");
    assert_eq!((applied.notes, applied.replacements), (3, 4));
    // The saved text has nothing to replace: it stays and is not listed.
    put(&root, "a.md", "foo");
    put(&root, "b.md", "foo");
    put(&root, "c.md", "x");
    let applied = apply_after_a_save(&root, &excluded, ("b.md", "new")).unwrap();
    assert_eq!(get(&root, "b.md"), "new");
    assert_eq!(applied.paths, vec!["a.md"]);
}

#[test]
fn a_saved_note_with_excluded_matches_is_skipped_and_named() {
    let root = temp_dir("saved-excluded");
    put(&root, "a.md", "foo foo");
    put(&root, "b.md", "foo");
    let excluded = Exclusions {
        notes: vec![],
        matches: vec![("a.md".into(), 0)],
    };
    let error = apply_after_a_save(&root, &excluded, ("a.md", "new foo foo")).unwrap_err();
    assert!(
        error.contains("a.md: changed meanwhile, skipped"),
        "{error}"
    );
    assert_eq!(get(&root, "a.md"), "new foo foo");
    assert_eq!(get(&root, "b.md"), "bar");
}

#[test]
fn non_utf8_notes_are_skipped() {
    let root = temp_dir("binary");
    fs::write(root.join("bin.md"), [0xff, 0xfe, b'f', b'o', b'o']).unwrap();
    assert!(preview(&root, &opts("foo", "bar")).unwrap().is_empty());
}
