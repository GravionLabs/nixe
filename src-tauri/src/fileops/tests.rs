use super::*;
use crate::test_dir::TestDir;

fn tmp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-fileops-{name}-"))
}

#[test]
fn entry_exists_sees_hidden_and_non_markdown_entries() {
    let root = tmp("exists");
    fs::write(root.join(".hidden"), "").unwrap();
    fs::write(root.join("a.txt"), "").unwrap();
    fs::create_dir(root.join("empty")).unwrap();
    assert!(entry_exists(&root.join(".hidden")));
    assert!(entry_exists(&root.join("a.txt")));
    assert!(entry_exists(&root.join("empty")));
    assert!(!entry_exists(&root.join("missing")));
}

fn nixe(root: &Path, json: &str) {
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(root.join(crate::vault::config::SOURCE), json).unwrap();
}

/// The Obsidian files that set every value the fallback used to read (ADR 0007).
fn obsidian(root: &Path) {
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    fs::write(
        root.join(".obsidian/app.json"),
        r#"{"newFileLocation":"folder","newFileFolderPath":"Obsidian"}"#,
    )
    .unwrap();
    fs::write(
        root.join(".obsidian/templates.json"),
        r#"{"folder":"ObsidianTemplates"}"#,
    )
    .unwrap();
    fs::write(
        root.join(".obsidian/daily-notes.json"),
        r#"{"folder":"ObsidianDaily","format":"DD.MM.YYYY","template":"T/Daily"}"#,
    )
    .unwrap();
}

#[test]
fn location_defaults_to_the_root() {
    let root = tmp("loc-default");
    assert_eq!(new_note_location(&root).location, "root");
    nixe(&root, "not json");
    assert_eq!(new_note_location(&root).location, "root");
}

#[test]
fn the_location_comes_from_the_config() {
    let root = tmp("loc-nixe");
    nixe(
        &root,
        r#"{"folders":{"inbox":"Inbox"},"newNotes":{"location":"current"}}"#,
    );
    assert_eq!(
        new_note_location(&root),
        NewNoteLocation {
            location: "current".into(),
            folder: String::new()
        }
    );
    nixe(
        &root,
        r#"{"folders":{"inbox":"Inbox"},"newNotes":{"location":"folder"}}"#,
    );
    let l = new_note_location(&root);
    assert_eq!(
        (l.location.as_str(), l.folder.as_str()),
        ("folder", "Inbox")
    );
    nixe(&root, r#"{"newNotes":{"location":"folder"}}"#);
    assert_eq!(
        new_note_location(&root),
        NewNoteLocation {
            location: "root".into(),
            folder: String::new()
        }
    );
}

#[test]
fn an_unknown_location_of_the_config_is_unset() {
    let root = tmp("loc-nixe-odd");
    nixe(
        &root,
        r#"{"newNotes":{"location":"elsewhere","folder":"N"}}"#,
    );
    let l = new_note_location(&root);
    assert_eq!((l.location.as_str(), l.folder.as_str()), ("folder", "N"));
    nixe(&root, r#"{"newNotes":{"location":3}}"#);
    assert_eq!(new_note_location(&root).location, "root");
}

#[test]
fn daily_notes_and_templates_come_from_the_config() {
    let root = tmp("daily");
    assert_eq!(daily_notes_config(&root), DailyNotesConfig::default());
    assert_eq!(template_folder(&root), None);
    nixe(&root, r#"{"daily":{"folder":"","format":"","template":5}}"#);
    assert_eq!(daily_notes_config(&root), DailyNotesConfig::default());
    nixe(
        &root,
        r#"{"daily":{"folder":"Journal/Days","format":"YYYY/MM/YYYY-MM-DD","template":"Templates/Daily"},"templates":{"folder":"Meta/Templates"}}"#,
    );
    assert_eq!(
        daily_notes_config(&root),
        DailyNotesConfig {
            folder: Some("Journal/Days".into()),
            format: Some("YYYY/MM/YYYY-MM-DD".into()),
            template: Some("Templates/Daily".into()),
        }
    );
    assert_eq!(template_folder(&root).as_deref(), Some("Meta/Templates"));
}

#[test]
fn a_vault_with_only_obsidian_files_gets_the_defaults() {
    let root = tmp("obsidian-only");
    obsidian(&root);
    assert_eq!(new_note_location(&root).location, "root");
    assert_eq!(template_folder(&root), None);
    assert_eq!(daily_notes_config(&root), DailyNotesConfig::default());
}

#[test]
fn obsidian_files_next_to_a_config_are_ignored() {
    let root = tmp("obsidian-and-nixe");
    obsidian(&root);
    nixe(
        &root,
        r#"{"schemaVersion":2,"daily":{"format":"YYYY-MM-DD"}}"#,
    );
    assert_eq!(new_note_location(&root).location, "root");
    assert_eq!(template_folder(&root), None);
    assert_eq!(
        daily_notes_config(&root),
        DailyNotesConfig {
            folder: None,
            format: Some("YYYY-MM-DD".into()),
            template: None,
        }
    );
}

#[test]
fn create_file_makes_an_empty_note_and_never_overwrites() {
    let root = tmp("cf");
    create_file(&root, &root.join("Untitled.md")).unwrap();
    assert_eq!(fs::read_to_string(root.join("Untitled.md")).unwrap(), "");
    fs::write(root.join("keep.md"), "keep").unwrap();
    assert!(create_file(&root, &root.join("keep.md")).is_err());
    assert_eq!(fs::read_to_string(root.join("keep.md")).unwrap(), "keep");
    assert!(create_file(&root, &root.join("nope").join("x.md")).is_err());
}

#[test]
fn create_refuses_paths_outside_the_root() {
    let base = tmp("outside");
    let root = base.join("vault");
    let other = base.join("vault-evil");
    fs::create_dir_all(&root).unwrap();
    fs::create_dir_all(&other).unwrap();
    assert!(create_file(&root, &other.join("x.md")).is_err());
    assert!(create_file(&root, &root.join("..").join("vault-evil").join("x.md")).is_err());
    assert!(create_dir(&root, &other.join("d")).is_err());
    assert!(create_dir(&root, &root.join("..").join("d")).is_err());
    assert!(!other.join("x.md").exists() && !other.join("d").exists());
}

#[test]
fn read_file_stays_inside_the_vault() {
    let dir = tmp("read");
    let root = dir.join("vault");
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::write(root.join("sub/a.md"), "in").unwrap();
    fs::write(dir.join("secret.md"), "out").unwrap();

    assert_eq!(read_file(&root, &root.join("sub/a.md")).unwrap(), "in");
    for path in [dir.join("secret.md"), root.join("../secret.md")] {
        assert_eq!(
            read_file(&root, &path).unwrap_err().code,
            ErrorCode::OutsideVault
        );
    }
    assert!(read_file(&root, &root.join("sub")).is_err());
    assert!(read_file(&root, &root.join("missing.md")).is_err());
}

#[cfg(unix)]
#[test]
fn read_file_follows_no_link_out_of_the_vault() {
    let dir = tmp("read-link");
    let root = dir.join("vault");
    fs::create_dir_all(&root).unwrap();
    fs::write(dir.join("secret.md"), "out").unwrap();
    std::os::unix::fs::symlink(dir.join("secret.md"), root.join("file.md")).unwrap();
    std::os::unix::fs::symlink(dir.as_os_str(), root.join("up")).unwrap();
    for path in ["file.md", "up/secret.md"] {
        assert!(read_file(&root, &root.join(path)).unwrap_err().code == ErrorCode::OutsideVault);
    }
}

#[test]
fn create_dir_makes_missing_parents() {
    let root = tmp("cd");
    create_dir(&root, &root.join("a").join("b")).unwrap();
    assert!(root.join("a/b").is_dir());
    create_dir(&root, &root.join("a").join("b")).unwrap();
}

#[test]
fn create_dir_accepts_the_vault_root() {
    let base = tmp("cd-root");
    let root = base.join("vault");
    fs::create_dir_all(&root).unwrap();
    create_dir(&root, &root).unwrap();
    assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    assert!(create_dir(&root, &base).is_err());
    assert!(create_dir(&root, &root.join("..")).is_err());
}

#[cfg(unix)]
#[test]
fn create_dir_accepts_the_vault_root_given_through_a_symlink() {
    let base = tmp("cd-root-link");
    let root = base.join("vault");
    let link = base.join("link");
    fs::create_dir_all(&root).unwrap();
    std::os::unix::fs::symlink(&root, &link).unwrap();
    for (given, path) in [(&link, &link), (&link, &root), (&root, &link)] {
        create_dir(given, path).unwrap();
    }
    assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    assert!(create_dir(&link, &base).is_err());
}

#[test]
fn rename_moves_notes_and_folders() {
    let root = tmp("rn");
    fs::write(root.join("a.md"), "a").unwrap();
    fs::create_dir_all(root.join("d")).unwrap();
    fs::write(root.join("d/x.md"), "x").unwrap();
    rename_path(&root, &root.join("a.md"), &root.join("b.md")).unwrap();
    assert!(!root.join("a.md").exists());
    assert_eq!(fs::read_to_string(root.join("b.md")).unwrap(), "a");
    rename_path(&root, &root.join("d"), &root.join("e")).unwrap();
    assert!(root.join("e/x.md").is_file());
    rename_path(&root, &root.join("b.md"), &root.join("e").join("b.md")).unwrap();
    assert!(root.join("e/b.md").is_file());
}

#[test]
fn rename_refuses_to_replace_and_to_leave_the_vault() {
    let base = tmp("rn-out");
    let root = base.join("vault");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("a.md"), "a").unwrap();
    fs::write(root.join("b.md"), "b").unwrap();
    fs::write(base.join("secret.md"), "s").unwrap();
    assert!(rename_path(&root, &root.join("a.md"), &root.join("b.md")).is_err());
    assert_eq!(fs::read_to_string(root.join("b.md")).unwrap(), "b");
    assert!(rename_path(&root, &root.join("a.md"), &base.join("a.md")).is_err());
    assert!(rename_path(&root, &base.join("secret.md"), &root.join("s.md")).is_err());
    assert!(rename_path(&root, &root, &base.join("moved")).is_err());
    assert!(rename_path(&root, &root.join("a.md"), &root.join("..").join("a.md")).is_err());
    assert!(base.join("secret.md").exists() && root.join("a.md").exists());
    fs::create_dir_all(root.join("d")).unwrap();
    assert!(rename_path(&root, &root.join("d"), &root.join("d").join("in")).is_err());
    assert!(rename_path(&root, &root.join("missing.md"), &root.join("m.md")).is_err());
}

#[test]
fn rename_allows_a_case_only_change() {
    let root = tmp("rn-case");
    fs::write(root.join("a.md"), "a").unwrap();
    rename_path(&root, &root.join("a.md"), &root.join("A.md")).unwrap();
    let names: Vec<_> = fs::read_dir(&root)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, vec!["A.md"]);
}

#[test]
fn trash_moves_into_the_vault_trash_and_numbers_taken_names() {
    let root = tmp("trash");
    fs::write(root.join("a.md"), "1").unwrap();
    let dest = trash_path(&root, &root.join("a.md")).unwrap();
    assert_eq!(dest, root.join(".trash").join("a.md"));
    assert!(!root.join("a.md").exists());
    fs::write(root.join("a.md"), "2").unwrap();
    let dest = trash_path(&root, &root.join("a.md")).unwrap();
    assert_eq!(dest, root.join(".trash").join("a 2.md"));
    assert_eq!(fs::read_to_string(root.join(".trash/a.md")).unwrap(), "1");
    fs::create_dir_all(root.join("d")).unwrap();
    fs::write(root.join("d/x.md"), "x").unwrap();
    trash_path(&root, &root.join("d")).unwrap();
    assert!(root.join(".trash/d/x.md").is_file());
}

#[test]
fn trash_refuses_the_root_the_trash_and_outside_paths() {
    let base = tmp("trash-out");
    let root = base.join("vault");
    fs::create_dir_all(root.join(".trash")).unwrap();
    fs::write(root.join(".trash/t.md"), "t").unwrap();
    fs::write(base.join("secret.md"), "s").unwrap();
    assert!(trash_path(&root, &root).is_err());
    assert!(trash_path(&root, &root.join(".trash")).is_err());
    assert!(trash_path(&root, &root.join(".trash/t.md")).is_err());
    assert!(trash_path(&root, &base.join("secret.md")).is_err());
    assert!(trash_path(&root, &root.join("..").join("secret.md")).is_err());
    assert!(base.join("secret.md").exists());
}

#[cfg(unix)]
#[test]
fn symlinks_do_not_lead_out_of_the_root() {
    let base = tmp("links");
    let root = base.join("vault");
    let other = base.join("other");
    fs::create_dir_all(&root).unwrap();
    fs::create_dir_all(&other).unwrap();
    fs::write(other.join("s.md"), "s").unwrap();
    std::os::unix::fs::symlink(&other, root.join("dir")).unwrap();
    assert!(create_file(&root, &root.join("dir").join("x.md")).is_err());
    assert!(create_dir(&root, &root.join("dir").join("d")).is_err());
    assert!(rename_path(&root, &root.join("dir").join("s.md"), &root.join("s.md")).is_err());
    assert!(trash_path(&root, &root.join("dir").join("s.md")).is_err());
    assert!(other.join("s.md").exists());
    // The link itself may be trashed; the folder it points to stays untouched.
    trash_path(&root, &root.join("dir")).unwrap();
    assert!(other.join("s.md").exists());
}

#[test]
fn every_error_carries_its_code_also_for_a_path_named_network_plan() {
    let dir = tmp("codes");
    let root = dir.join("vault");
    fs::create_dir_all(root.join("Projects")).unwrap();
    let plan = root.join("Projects/Network plan.md");
    fs::write(&plan, "plan").unwrap();
    fs::write(root.join("Projects/Conflict resolved.md"), "x").unwrap();

    let err = create_file(&root, &plan).unwrap_err();
    assert_eq!(err.code, ErrorCode::AlreadyExists, "{err}");
    let err = rename_path(&root, &plan, &root.join("Projects/Conflict resolved.md")).unwrap_err();
    assert_eq!(err.code, ErrorCode::AlreadyExists, "{err}");
    assert_eq!(
        err.params["path"],
        root.join("Projects/Conflict resolved.md")
            .display()
            .to_string()
    );
    let missing = root.join("Projects/Network down.md");
    assert_eq!(
        trash_path(&root, &missing).unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(
        read_file(&root, &missing).unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(
        read_file(&root, &root.join("Projects")).unwrap_err().code,
        ErrorCode::ReadFailed
    );
    assert_eq!(
        create_file(&root, &root.join("../Network plan.md"))
            .unwrap_err()
            .code,
        ErrorCode::OutsideVault
    );
    let err = rename_path(&root, &root.join("Projects"), &root.join("Projects/Sub")).unwrap_err();
    assert_eq!(err.code, ErrorCode::Unknown, "{err}");
}
