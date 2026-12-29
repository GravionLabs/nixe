use super::*;
use crate::git;
use crate::test_dir::TestDir;

fn renamed(text: &str, from: &str, to: &str) -> Option<String> {
    retag(text, &Renaming::new(from, to).unwrap()).unwrap()
}

/// `text` after `work` was renamed to `job`; the same rename again changes nothing.
fn job(text: &str) -> String {
    let out = renamed(text, "work", "job").unwrap_or_else(|| text.to_string());
    assert_eq!(renamed(&out, "work", "job"), None, "again: {out}");
    out
}

#[test]
fn the_body_changes_where_the_index_sees_the_tag() {
    for (text, expected) in [
        ("#work", "#job"),
        (
            "a #work, #work. (#work)\n#work",
            "a #job, #job. (#job)\n#job",
        ),
        ("#Work #WORK", "#job #job"),
        ("#work/next #work/a/b", "#job/next #job/a/b"),
        ("#work- #work/", "#job- #job/"),
        ("# Plan #work\n- [ ] x #work", "# Plan #job\n- [ ] x #job"),
        (
            "über #work äöü #work\r\n#work\r\n",
            "über #job äöü #job\r\n#job\r\n",
        ),
        ("\u{feff}#work\n", "\u{feff}#job\n"),
        ("`x` #work `#work` #work", "`x` #job `#work` #job"),
        ("%%ä #work%% #work", "%%ä #work%% #job"),
        (
            "[[Ä#work]] #work [a](b.md#work) #work",
            "[[Ä#work]] #job [a](b.md#work) #job",
        ),
        ("[#work](a.md#work)", "[#job](a.md#work)"),
        ("1. [a\n2. b](#work)", "1. [a\n2. b](#job)"),
        ("`a\r\n#work` #work `b`", "`a\r\n#work` #job `b`"),
        ("> `a %%\n> b` #work%%c%%", "> `a %%\n> b` #job%%c%%"),
        ("text\n    #work\n\n    #work", "text\n    #job\n\n    #work"),
        ("- a\n\n  #work\n\n      #work", "- a\n\n  #job\n\n      #work"),
        (
            "%%c%%<a href=\"#work\">ä</a> #work https://x.org/(#work) #wo%%d%%rk\r\n\r\n[a]: #work\r\n#work",
            "%%c%%<a href=\"#work\">ä</a> #job https://x.org/(#work) #job%%d%%\r\n\r\n[a]: #work\r\n#job",
        ),
    ] {
        assert_eq!(job(text), expected);
    }
}

#[test]
fn what_is_no_such_tag_stays_byte_for_byte() {
    for text in [
        "",
        "work",
        "# work\n## work",
        "#workshop #home/work #work_2 a#work \\#work",
        "```\n#work\n```\n~~~\n#work\n~~~",
        "> ```\n> #work\n> ```",
        "`#work` ``a ` #work``",
        "%% #work %%\n%%\n#work\n%%",
        "[[#work]] [[Note#work|#work]] ![[a#work]]",
        "[text](Note.md#work) [text](#work)",
        "https://example.org/#work <https://example.org/a#work>",
        "https://x.org/(#work) <https://x.org/(#work)>",
        "[a]: #work\n[b]: <#work> \"#work\"",
        "<a href=\"#work\">x</a>",
        "text <a\n  class=\"b\" href='#work'>x</a>",
        "<!-- #work -->",
        "see [the part\nabout it](#work)",
        "[x](\r\n#work)",
        "[x\ny](a.md \"#work\")",
        "see [the function\n`long_name`\nfor it](#work)",
        "[the function\r\n`long_name`\r\nfor it](a.md \"#work\")",
        "see [the function\n%%c%%\nfor it](#work)",
        "- see [the year\n  2024. It was](#work)",
        "[a]:\n#work",
        "run `git log\n--grep #work` now",
        "`a\r\n#work b`",
        "> `a\n> #work b`",
        "`a\nb` c `d #work`",
        "text\n\n    #work\n",
        "- a\n\n      #work\n",
        "text\r\n\r\n\t#work\r\n",
        "> <a\n> href=\"#work\">x</a>",
        "#\n    #work",
        "| Key | Use |\n| --- | --- |\n| Ctrl+` | terminal |\n| x | `grep #work` |",
        "| Key | Use |\n| --- | --- |\n| a | b |\n    #work",
        "[^1]: ```\n    #work\n    ```\n\n| Key | Use |\n| --- | --- |\n| Ctrl+` | `grep #work` |",
        "---\ntitle: '#work'\ntopics: [work]\n---\ntext",
    ] {
        assert_eq!(renamed(text, "work", "job"), None, "{text}");
    }
}

#[test]
fn a_comment_inside_a_tag_stays() {
    // The index reads a line without its comments, so these are the tags `work` and `work/next`.
    assert_eq!(job("#wo%%c%%rk x"), "#job%%c%% x");
    assert_eq!(job("#%%c%%work%%d%%/next"), "#%%c%%job%%d%%/next");
    // And here none starts, or it is a longer one.
    assert_eq!(renamed("a%%c%%#work", "work", "job"), None);
    assert_eq!(renamed("#work%%c%%shop", "work", "job"), None);
}

#[test]
fn umlauts_are_found_in_any_case() {
    assert_eq!(
        renamed("#Übersicht/A #übersicht", "ÜBERSICHT", "Größe").unwrap(),
        "#Größe/A #Größe"
    );
}

/// Every text of up to four of these parts: the tags the index reads from the changed text are
/// the old ones with the name replaced.
#[test]
fn the_index_reads_the_old_tags_with_the_name_replaced() {
    let texts = [
        "#work",
        "#Work/next",
        "#wo",
        "rk",
        "#job",
        "%%",
        "`",
        " ",
        "\n",
        "[[",
        "]]",
        "](",
        "(",
        ")",
        "-",
        "/",
        "ä",
        "```",
    ];
    let targets = [
        "#work",
        "#Work/next",
        "https://x.org/",
        "<a href=\"",
        "\">",
        "[a]: ",
        "<!--",
        "-->",
        "<",
        "(",
        ")",
        " ",
        "\n",
        "\\",
        "%%",
    ];
    for parts in [&texts[..], &targets[..]] {
        compare_with_the_index(parts);
    }
}

fn compare_with_the_index(parts: &[&str]) {
    let replaced = |tag: &str| {
        let lower = tag.to_lowercase();
        if lower == "work" {
            "job".to_string()
        } else if lower.starts_with("work/") {
            format!("job{}", &tag["work".len()..])
        } else {
            tag.to_string()
        }
    };
    let mut changed = 0;
    for n in 0..parts.len().pow(4) {
        let text: String = (0..4)
            .map(|i| parts[n / parts.len().pow(i) % parts.len()])
            .collect();
        let mut expected: Vec<String> = Vec::new();
        for tag in extract(&text).tags {
            let tag = replaced(&tag);
            if !expected.contains(&tag) {
                expected.push(tag);
            }
        }
        let next = renamed(&text, "work", "job");
        changed += usize::from(next.is_some());
        assert_eq!(
            extract(&next.unwrap_or(text.clone())).tags,
            expected,
            "{text:?}"
        );
    }
    assert!(changed > 1000, "{changed}");
}

#[test]
fn the_frontmatter_changes_only_in_its_tags() {
    for (yaml, expected) in [
        ("tags: work", "tags: job"),
        ("tag: '#work'", "tag: '#job'"),
        ("TAGS: work, home  other/x", "TAGS: job, home  other/x"),
        ("tags: \"#Work #work/next\"", "tags: \"#job #job/next\""),
        ("tags: [work, home]", "tags:\n  - job\n  - home"),
        (
            "Tag:\n- home # why\n- '#work/next'",
            "Tag:\n- home # why\n- '#job/next'",
        ),
        ("tags:\n  - 2024\n  - work", "tags:\n  - '2024'\n  - job"),
        // A comment stays behind its item.
        (
            "tags: # all\n  - work\n  # between\n  - home # why",
            "tags: # all\n  - job\n  # between\n  - home # why",
        ),
        (
            "tags:\n- work  # main\n- 2024 # year\n- '#Work/next' # '#work'",
            "tags:\n- job  # main\n- '2024' # year\n- '#job/next' # '#work'",
        ),
        (
            "z: 1 # c\ntags: work # t\na: work",
            "z: 1 # c\ntags: job # t\na: work",
        ),
    ] {
        let note = |yaml: &str| format!("---\n{yaml}\n---\nwork\n");
        assert_eq!(job(&note(yaml)), note(expected));
        // With other line ends and a BOM.
        let crlf = |yaml: &str| format!("\u{feff}{}", note(yaml).replace('\n', "\r\n"));
        assert_eq!(job(&crlf(yaml)), crlf(expected));
    }
}

#[test]
fn the_frontmatter_stays_when_only_the_body_has_the_tag() {
    let text = "---\ntags: [home, home, workshop, home/work]\ntag:\n---\n#work\n";
    assert_eq!(job(text), text.replace("#work", "#job"));
}

#[test]
fn a_number_in_the_frontmatter_can_be_renamed() {
    assert_eq!(
        renamed("---\ntags: [2024, x]\n---\n#2024/a", "2024", "y2024").unwrap(),
        "---\ntags:\n  - y2024\n  - x\n---\n#y2024/a"
    );
}

#[test]
fn a_merge_lists_no_tag_twice() {
    for (yaml, expected) in [
        ("tags: [job, work, home]", "tags:\n  - job\n  - home"),
        ("tags:\n  - Work\n  - '#JOB'\n  - work", "tags:\n  - job"),
        (
            "tags:\n  - work # main\n  - job\n  - home # why",
            "tags:\n  - job # main\n  - home # why",
        ),
        ("tag: work\ntags:\n  - job\n", "tag: job\ntags: []\n"),
        ("tags: home, job, work", "tags: home, job"),
        ("tags: work, job, home", "tags: job, home"),
        ("tags: [job]\ntag: work", "tags: [job]\ntag: ''"),
    ] {
        let note = |yaml: &str| format!("---\n{yaml}\n---\n");
        assert_eq!(job(&note(yaml)), note(expected));
    }
}

#[test]
fn a_frontmatter_that_cannot_be_changed_is_an_error() {
    for text in [
        "---\ntags: [work\n---\n#work",
        "---\ntags: work\ntags: home\n---\n",
        "---\n{tags: [work], a: 1}\n---\n",
        "---\ntags: [work, [a]]\n---\n",
        "---\ntags: [work, # why\n  home]\n---\n#work",
        "---\ntags: &t [work]\nother: *t\n---\n",
        // The comment of an item that would be left out, or that cannot stay in its line.
        "---\ntags:\n  - work\n  - job # why\n---\n",
        "---\ntags:\n  - work\n  - # empty\n---\n",
        "---\ntags:\n  - \"a\n    b\"\n  - work # why\n---\n",
    ] {
        let renaming = Renaming::new("work", "job").unwrap();
        assert!(retag(text, &renaming).is_err(), "{text}");
    }
    // A broken one that does not name the tag is no reason to leave the body.
    assert_eq!(job("---\na: [x\n---\n#work"), "---\na: [x\n---\n#job");
}

#[test]
fn a_rename_of_the_case_changes_every_spelling() {
    let text = "---\ntags: [work, WORK/x]\n---\n#work #Work #wORK/next";
    let out = renamed(text, "work", "Work").unwrap();
    assert_eq!(
        out,
        "---\ntags:\n  - Work\n  - Work/x\n---\n#Work #Work #Work/next"
    );
    assert_eq!(renamed(&out, "work", "Work"), None);
}

#[test]
fn a_new_name_below_the_old_one_is_applied_once() {
    let text = "---\ntags: work\n---\n#work #work/next #work/old #work/older";
    let out = renamed(text, "work", "work/old").unwrap();
    assert_eq!(
        out,
        "---\ntags: work/old\n---\n#work/old #work/old/next #work/old #work/old/older"
    );
    assert_eq!(renamed(&out, "work", "work/old"), None);
}

#[test]
fn a_new_name_above_the_old_one_works() {
    assert_eq!(
        renamed("#work/old #work/old/x #work", "work/old", "work").unwrap(),
        "#work #work/x #work"
    );
}

#[test]
fn a_new_name_that_is_no_tag_is_refused_before_anything_is_written() {
    let root = repo("refused");
    put(&root, "a.md", "#work");
    for (name, why) in [
        ("", "needs a name"),
        ("#", "needs a name"),
        ("  ", "no blanks"),
        ("my job", "no blanks"),
        ("2024", "needs a letter"),
        ("a//b", "is empty"),
        ("/a", "is empty"),
        ("a/", "is empty"),
        ("a,b", "cannot have ','"),
        ("##a", "cannot have '#'"),
        ("a-", "does not end with '-'"),
    ] {
        let error = rename_tag(&root, "work", name, None).unwrap_err();
        assert!(error.contains(why), "{name}: {error}");
    }
    assert!(rename_tag(&root, "#", "job", None).is_err());
    assert_eq!(get(&root, "a.md"), "#work");
    assert!(git2::Repository::open(&root).unwrap().head().is_err());
}

// --- the operation -------------------------------------------------------------------------

fn put(root: &Path, path: &str, text: &str) {
    let abs = root.join(path);
    fs::create_dir_all(abs.parent().unwrap()).unwrap();
    fs::write(abs, text).unwrap();
}

fn get(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap()
}

fn repo(name: &str) -> TestDir {
    let dir = TestDir::new(&format!("nixe-retag-{name}-"));
    let mut cfg = git2::Repository::init(&dir).unwrap().config().unwrap();
    cfg.set_str("user.name", "T").unwrap();
    cfg.set_str("user.email", "t@example.com").unwrap();
    // The settings of the machine must not change the line ends that Undo writes.
    cfg.set_str("core.autocrlf", "false").unwrap();
    dir
}

/// The first lines of the commits, the newest first.
fn log(root: &Path) -> Vec<String> {
    let repo = git2::Repository::open(root).unwrap();
    let mut out = Vec::new();
    let mut commit = Some(repo.head().unwrap().peel_to_commit().unwrap());
    while let Some(c) = commit {
        out.push(c.summary().unwrap().unwrap().to_string());
        commit = c.parent(0).ok();
    }
    out
}

#[test]
fn the_rename_is_one_commit_and_undo_brings_every_note_back() {
    let root = repo("commit");
    let notes = [
        ("a.md", "---\ntags: [work, home]\n---\n#work\r\n"),
        ("sub/b.markdown", "#Work/next"),
        ("c.md", "#workshop"),
    ];
    for (path, text) in notes {
        put(&root, path, text);
    }
    fs::write(root.join("bin.md"), b"#work \xff").unwrap();
    let done = rename_tag(&root, "#work", "#job", None).unwrap();
    assert_eq!(done.value.notes, 2);
    assert_eq!(done.value.paths, ["a.md", "sub/b.markdown"]);
    assert_eq!(done.value.skipped.len(), 1);
    assert_eq!(done.value.skipped[0].path, "bin.md");
    assert_eq!(get(&root, "sub/b.markdown"), "#job/next");
    assert_eq!(
        log(&root),
        ["tags: work -> job, 2 notes", "checkpoint before tag rename"]
    );
    let operation = done.operation.unwrap();
    assert_eq!(operation.kind, "tags");
    git::undo_operation(&root, Some(&operation.id), None).unwrap();
    for (path, text) in notes {
        assert_eq!(get(&root, path), text);
    }
}

#[test]
fn the_same_name_makes_no_commit() {
    let root = repo("same");
    put(&root, "a.md", "#work #Work");
    let done = rename_tag(&root, "work", "#work", None).unwrap();
    assert_eq!((done.value, done.operation), (Renamed::default(), None));
    assert_eq!(get(&root, "a.md"), "#work #Work");
    assert!(git2::Repository::open(&root).unwrap().head().is_err());
}

#[test]
fn hidden_and_ignored_files_and_other_files_are_not_touched() {
    let root = TestDir::new("nixe-retag-files-");
    let untouched = [
        ".obsidian/a.md",
        ".git/a.md",
        ".trash/a.md",
        ".nixe/highlights/a.md",
        "sub/.hidden/deep/a.md",
        "build/a.md",
        "a.txt",
        "a.base",
    ];
    for path in untouched {
        put(&root, path, "#work");
    }
    put(&root, ".gitignore", "build/\n");
    put(&root, "sub/a.md", "#work");
    let done = rename_tag(&root, "work", "job", None).unwrap();
    assert_eq!(done.value.paths, ["sub/a.md"]);
    assert_eq!((done.value.skipped, done.operation), (vec![], None));
    for path in untouched {
        assert_eq!(get(&root, path), "#work", "{path}");
    }
}

#[test]
fn a_note_that_cannot_be_changed_is_named_and_stays_whole() {
    let root = repo("skipped");
    let broken = "---\ntags: [work, # why\n  home]\n---\n#work";
    put(&root, "a.md", broken);
    put(&root, "b.md", "#work");
    let done = rename_tag(&root, "work", "job", None).unwrap();
    assert_eq!(done.value.paths, ["b.md"]);
    assert_eq!(done.value.skipped[0].path, "a.md");
    assert!(done.value.skipped[0].reason.contains("comment"));
    assert_eq!(get(&root, "a.md"), broken);
    assert!(done.operation.is_some());
}

#[cfg(unix)]
#[test]
fn a_note_that_cannot_be_written_is_named_and_the_others_change() {
    use std::os::unix::fs::PermissionsExt;
    let root = repo("readonly");
    put(&root, "locked/a.md", "#work");
    put(&root, "b.md", "#work");
    let mode = |mode| {
        fs::set_permissions(root.join("locked"), fs::Permissions::from_mode(mode)).unwrap();
    };
    mode(0o555);
    // Root writes everywhere: then there is nothing to test.
    let writable = fs::write(root.join("locked/probe"), "").is_ok();
    let done = rename_tag(&root, "work", "job", None);
    mode(0o755);
    if writable {
        return;
    }
    let done = done.unwrap();
    assert_eq!(done.value.paths, ["b.md"]);
    assert_eq!(done.value.skipped[0].path, "locked/a.md");
    assert_eq!(get(&root, "locked/a.md"), "#work");
    assert!(done.operation.is_some());
}

#[test]
fn a_note_saved_between_reading_and_writing_keeps_that_change() {
    let root = TestDir::new("nixe-retag-saved-");
    for path in ["a.md", "b.md", "c.md", "d.md", "e.md"] {
        put(&root, path, "#work");
    }
    let renaming = Renaming::new("work", "job").unwrap();
    let (planned, skipped) = plan(&root, &renaming);
    put(&root, "b.md", "new #work/next");
    put(&root, "c.md", "no tag any more");
    put(&root, "d.md", "---\ntags: [work\n---\n");
    fs::remove_file(root.join("e.md")).unwrap();
    let done = write_planned(&root, &renaming, planned, skipped);
    assert_eq!(done.paths, ["a.md", "b.md"]);
    assert_eq!(get(&root, "b.md"), "new #job/next");
    assert_eq!(get(&root, "c.md"), "no tag any more");
    assert_eq!(get(&root, "d.md"), "---\ntags: [work\n---\n");
    let skipped: Vec<&str> = done.skipped.iter().map(|s| s.path.as_str()).collect();
    assert_eq!(skipped, ["d.md", "e.md"]);
    assert!(!root.join("e.md").exists());
}

#[test]
fn indented_code_behind_an_underlined_comment_line_stays_as_it_is() {
    for underline in ["===", "--"] {
        for note in [
            format!("%%c%%\n{underline}\n    #work\n"),
            format!("> %%c%%\n> {underline}\n>     #work\n"),
            format!("- %%c%%\n  {underline}\n      #work\n"),
            format!("[a]: b\n%%c%%\n{underline}\n    #work\n"),
        ] {
            assert_eq!(renamed(&note, "work", "job"), None, "{note}");
        }
    }
}
