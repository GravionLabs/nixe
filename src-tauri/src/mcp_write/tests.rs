use super::*;
use crate::test_dir::TestDir;

#[test]
fn the_guard_refuses_paths_outside_hidden_parts_and_non_notes() {
    for bad in [
        "../x/A.md",
        "/abs/A.md",
        "C:\\x\\A.md",
        "a:b/A.md",
        ".git/A.md",
        ".nixe/A.md",
        ".obsidian/A.md",
        ".agents/scripts/A.md",
        ".claude/A.md",
        "a/.hidden/A.md",
        ".A.md",
        "A.txt",
        "A",
        ".md",
        "",
    ] {
        assert!(checked_rel(bad).is_err(), "{bad}");
    }
    assert_eq!(checked_rel("./a//b\\A.md").unwrap(), "a/b/A.md");
    assert_eq!(checked_rel("A.MD").unwrap(), "A.MD");
}

#[test]
fn content_above_the_limit_is_refused() {
    assert!(check_size(&"x".repeat(write::MAX_BYTES)).is_ok());
    assert!(check_size(&"x".repeat(write::MAX_BYTES + 1)).is_err());
}

#[test]
fn create_writes_a_new_note_and_its_folder() {
    let dir = TestDir::new("nixe-mcp-write-new-");
    let rel = Target::WorkingTree
        .create(&dir, "a/b/Idea.md", "text\n")
        .unwrap();
    assert_eq!(rel, "a/b/Idea.md");
    assert_eq!(
        fs::read_to_string(dir.join("a/b/Idea.md")).unwrap(),
        "text\n"
    );
    Target::WorkingTree.create(&dir, "Empty.md", "").unwrap();
    assert_eq!(fs::read_to_string(dir.join("Empty.md")).unwrap(), "");
}

#[test]
fn create_never_replaces_a_file() {
    let dir = TestDir::new("nixe-mcp-write-exists-");
    fs::write(dir.join("Idea.md"), "old").unwrap();
    let err = Target::WorkingTree
        .create(&dir, "Idea.md", "new")
        .unwrap_err();
    assert!(err.contains("Idea.md") && err.contains("exists"), "{err}");
    assert!(!err.contains(&*dir.to_string_lossy()), "{err}");
    assert_eq!(fs::read_to_string(dir.join("Idea.md")).unwrap(), "old");
}

#[test]
fn create_refuses_a_hidden_path_and_creates_nothing() {
    let dir = TestDir::new("nixe-mcp-write-hidden-");
    for rel in [".git/A.md", "a/.hidden/A.md", "../A.md"] {
        assert!(Target::WorkingTree.create(&dir, rel, "x").is_err(), "{rel}");
    }
    assert_eq!(fs::read_dir(&*dir).unwrap().count(), 0);
}

#[cfg(unix)]
#[test]
fn create_refuses_a_symlink_out_of_the_vault_or_into_a_hidden_folder() {
    let base = TestDir::new("nixe-mcp-write-link-");
    let (vault, outside) = (base.join("vault"), base.join("outside"));
    fs::create_dir_all(vault.join(".git")).unwrap();
    fs::create_dir_all(&outside).unwrap();
    std::os::unix::fs::symlink(&outside, vault.join("out")).unwrap();
    std::os::unix::fs::symlink(vault.join(".git"), vault.join("git")).unwrap();
    for rel in ["out/A.md", "out/new/A.md", "git/A.md"] {
        assert!(
            Target::WorkingTree.create(&vault, rel, "x").is_err(),
            "{rel}"
        );
    }
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    assert_eq!(fs::read_dir(vault.join(".git")).unwrap().count(), 0);
}

#[test]
fn a_template_must_lie_in_the_template_folder() {
    let dir = TestDir::new("nixe-mcp-write-template-");
    fs::create_dir_all(dir.join(".nixe")).unwrap();
    fs::create_dir_all(dir.join("Templates")).unwrap();
    fs::write(
        dir.join(".nixe/config.json"),
        r#"{"templates": {"folder": "Templates"}}"#,
    )
    .unwrap();
    fs::write(dir.join("Templates/Meeting.md"), "# {{title}}\n").unwrap();
    fs::write(dir.join("Other.md"), "other").unwrap();
    assert_eq!(
        template_text(&Target::WorkingTree, &dir, "Meeting").unwrap(),
        "# {{title}}\n"
    );
    assert_eq!(
        template_text(&Target::WorkingTree, &dir, "Templates/Meeting.md").unwrap(),
        "# {{title}}\n"
    );
    for (bad, says) in [
        ("Other", "no such template"),
        ("../Other", "outside the vault"),
        ("/Other", "outside the vault"),
        ("Notes/Other", "outside the template folder"),
        ("Missing", "no such template"),
    ] {
        let err = template_text(&Target::WorkingTree, &dir, bad).unwrap_err();
        assert!(err.contains(says), "{bad}: {err}");
    }
}

#[test]
fn a_new_note_goes_to_the_given_folder_else_to_the_new_note_folder() {
    let dir = TestDir::new("nixe-mcp-write-rel-");
    let rel = |folder: Option<&str>| note_rel(&dir, folder.map(str::to_string), "A.md");
    assert_eq!(rel(None).unwrap(), "A.md");
    assert_eq!(rel(Some("")).unwrap(), "A.md");
    assert_eq!(rel(Some("x/y/")).unwrap(), "x/y/A.md");
    fs::create_dir_all(dir.join(".nixe")).unwrap();
    let config = r#"{"newNotes": {"folder": "Inbox"}}"#;
    fs::write(dir.join(".nixe/config.json"), config).unwrap();
    assert_eq!(rel(None).unwrap(), "Inbox/A.md");
    // Trimmed first, `/abs` would be the vault folder `abs`.
    for bad in ["/abs", "\\abs", "C:\\x", "../x", "a/../../x"] {
        let err = rel(Some(bad)).unwrap_err();
        assert!(err.contains("outside the vault"), "{bad}: {err}");
    }
}

#[test]
fn append_needs_text_and_either_a_note_or_the_daily_note() {
    assert_eq!(append_goal("x", Some("A"), None), Ok(Some("A")));
    assert_eq!(append_goal("x", Some("A"), Some(false)), Ok(Some("A")));
    assert_eq!(append_goal("x", None, Some(true)), Ok(None));
    let err = append_goal("", Some("A"), None).unwrap_err();
    assert!(err.contains("`text` is empty"), "{err}");
    for (note, daily) in [(Some("A"), Some(true)), (None, Some(false)), (None, None)] {
        let err = append_goal("x", note, daily).unwrap_err();
        assert!(err.contains("either `note` or `daily: true`"), "{err}");
    }
}

#[test]
fn the_note_text_is_the_template_then_the_content() {
    assert_eq!(note_text(Some("# T".into()), Some("body")), "# T\nbody\n");
    assert_eq!(note_text(Some("# T\n".into()), None), "# T\n");
    assert_eq!(note_text(None, Some("body")), "body");
    assert_eq!(note_text(None, None), "");
}

#[test]
fn a_note_changed_since_it_was_read_is_not_overwritten() {
    let dir = TestDir::new("nixe-mcp-write-changed-");
    fs::write(dir.join("Idea.md"), "old\n").unwrap();
    let read = Target::WorkingTree.read(&dir, "Idea.md").unwrap().unwrap();
    fs::write(dir.join("Idea.md"), "theirs\n").unwrap();
    let err = Target::WorkingTree
        .replace(&dir, "Idea.md", &read, "old\nmine\n")
        .unwrap_err();
    assert!(err.contains("Idea.md") && err.contains("changed"), "{err}");
    assert!(!err.contains(&*dir.to_string_lossy()), "{err}");
    assert_eq!(fs::read_to_string(dir.join("Idea.md")).unwrap(), "theirs\n");
    assert_eq!(fs::read_dir(&*dir).unwrap().count(), 1);
}

#[test]
fn append_keeps_the_text_and_adds_whole_lines() {
    let dir = TestDir::new("nixe-mcp-write-append-");
    fs::write(dir.join("A.md"), "one\r\ntwo").unwrap();
    append_to(&Target::WorkingTree, &dir, "A.md", "three").unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("A.md")).unwrap(),
        "one\r\ntwo\nthree\n"
    );
    assert!(append_to(&Target::WorkingTree, &dir, "Missing.md", "x").is_err());
    assert!(!dir.join("Missing.md").exists());
}

#[test]
fn set_property_changes_an_existing_note_only() {
    let dir = TestDir::new("nixe-mcp-write-property-");
    fs::write(dir.join("A.md"), "text\n").unwrap();
    let done = Value::from("done");
    set_in(&Target::WorkingTree, &dir, "A.md", "status", &done).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("A.md")).unwrap(),
        "---\nstatus: done\n---\ntext\n"
    );
    let big = Value::from("x".repeat(write::MAX_BYTES));
    assert!(set_in(&Target::WorkingTree, &dir, "A.md", "k", &big).is_err());
    assert!(set_in(&Target::WorkingTree, &dir, "B.md", "k", &done).is_err());
    assert!(!dir.join("B.md").exists());
}

#[test]
fn append_refuses_too_much_text_and_a_note_that_is_not_utf8() {
    let dir = TestDir::new("nixe-mcp-write-append-bad-");
    fs::write(dir.join("A.md"), "a").unwrap();
    let big = "x".repeat(write::MAX_BYTES);
    assert!(append_to(&Target::WorkingTree, &dir, "A.md", &big).is_err());
    assert_eq!(fs::read(dir.join("A.md")).unwrap(), b"a");
    fs::write(dir.join("B.md"), [0xff, 0xfe]).unwrap();
    assert!(append_to(&Target::WorkingTree, &dir, "B.md", "x").is_err());
    assert_eq!(fs::read(dir.join("B.md")).unwrap(), [0xff, 0xfe]);
}

#[cfg(unix)]
#[test]
fn append_refuses_a_symlink_out_of_the_vault_into_a_hidden_folder_or_to_no_note() {
    let base = TestDir::new("nixe-mcp-write-append-link-");
    let vault = base.join("vault");
    fs::create_dir_all(vault.join(".git")).unwrap();
    let targets = [
        ("Out.md", base.join("outside.md")),
        ("Git.md", vault.join(".git/x.md")),
        ("Json.md", vault.join("data.json")),
    ];
    for (link, target) in &targets {
        fs::write(target, "keep").unwrap();
        std::os::unix::fs::symlink(target, vault.join(link)).unwrap();
    }
    for (link, target) in &targets {
        assert!(
            append_to(&Target::WorkingTree, &vault, link, "x").is_err(),
            "{link}"
        );
        assert_eq!(fs::read_to_string(target).unwrap(), "keep", "{link}");
    }
}

fn noon() -> DateTime<FixedOffset> {
    use chrono::TimeZone;
    FixedOffset::east_opt(3600)
        .unwrap()
        .with_ymd_and_hms(2026, 3, 2, 12, 0, 0)
        .unwrap()
}

fn daily_vault(name: &str, config: &str) -> TestDir {
    let dir = TestDir::new(&format!("nixe-mcp-write-{name}-"));
    fs::create_dir_all(dir.join(".nixe")).unwrap();
    fs::write(dir.join(".nixe/config.json"), config).unwrap();
    dir
}

#[test]
fn the_daily_note_is_created_from_its_template_then_appended_to() {
    let dir = daily_vault(
        "daily",
        r#"{"daily": {"folder": "Journal", "template": "Templates/Daily"}}"#,
    );
    fs::create_dir_all(dir.join("Templates")).unwrap();
    fs::write(dir.join("Templates/Daily.md"), "# {{title}}\n").unwrap();
    let first = append_daily(&Target::WorkingTree, &dir, "- one", &noon()).unwrap();
    assert_eq!(first.path, "Journal/2026-03-02.md");
    assert!(first.created);
    let second = append_daily(&Target::WorkingTree, &dir, "- two", &noon()).unwrap();
    assert!(!second.created);
    assert_eq!(
        fs::read_to_string(dir.join("Journal/2026-03-02.md")).unwrap(),
        "# 2026-03-02\n- one\n- two\n"
    );
}

#[test]
fn the_daily_note_needs_its_template_inside_the_vault_and_a_visible_folder() {
    for config in [
        r#"{"daily": {"template": "Nope"}}"#,
        r#"{"daily": {"folder": ".hidden"}}"#,
    ] {
        let base = TestDir::new("nixe-mcp-write-daily-bad-");
        let vault = base.join("vault");
        fs::create_dir_all(vault.join(".nixe")).unwrap();
        fs::write(vault.join(".nixe/config.json"), config).unwrap();
        fs::write(base.join("secret.md"), "secret").unwrap();
        assert!(
            append_daily(&Target::WorkingTree, &vault, "x", &noon()).is_err(),
            "{config}"
        );
        assert_eq!(fs::read_dir(&vault).unwrap().count(), 1, "{config}");
    }
}

#[cfg(unix)]
#[test]
fn the_daily_note_takes_no_template_through_a_link_out_of_the_vault() {
    let dir = daily_vault("daily-link", r#"{"daily": {"template": "Daily"}}"#);
    let outside = TestDir::new("nixe-mcp-write-daily-outside-");
    fs::write(outside.join("key"), "PRIVATE KEY").unwrap();
    std::os::unix::fs::symlink(outside.join("key"), dir.join("Daily.md")).unwrap();
    let err = append_daily(&Target::WorkingTree, &dir, "x", &noon()).err();
    assert!(err.is_some_and(|e| e.contains("outside the vault")));
    assert!(!dir.join("2026-03-02.md").exists());
}
