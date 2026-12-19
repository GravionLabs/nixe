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

#[test]
fn location_defaults_to_the_root() {
    let root = tmp("loc-default");
    assert_eq!(new_note_location(&root).location, "root");
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    fs::write(root.join(".obsidian/app.json"), "not json").unwrap();
    assert_eq!(new_note_location(&root).location, "root");
    fs::write(root.join(".obsidian/app.json"), "{}").unwrap();
    assert_eq!(new_note_location(&root).location, "root");
}

#[test]
fn location_reads_folder_and_current() {
    let root = tmp("loc-folder");
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    let app = root.join(".obsidian/app.json");
    fs::write(
        &app,
        r#"{"newFileLocation":"folder","newFileFolderPath":"/Inbox/New/"}"#,
    )
    .unwrap();
    let l = new_note_location(&root);
    assert_eq!(
        (l.location.as_str(), l.folder.as_str()),
        ("folder", "Inbox/New")
    );
    fs::write(
        &app,
        r#"{"newFileLocation":"folder","newFileFolderPath":""}"#,
    )
    .unwrap();
    assert_eq!(new_note_location(&root).location, "root");
    fs::write(&app, r#"{"newFileLocation":"current"}"#).unwrap();
    assert_eq!(new_note_location(&root).location, "current");
}

fn nixe(root: &Path, json: &str) {
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(root.join(config::SOURCE), json).unwrap();
}

#[test]
fn the_location_of_the_config_wins_over_app_json() {
    let root = tmp("loc-nixe");
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    fs::write(
        root.join(".obsidian/app.json"),
        r#"{"newFileLocation":"folder","newFileFolderPath":"Obsidian"}"#,
    )
    .unwrap();
    nixe(
        &root,
        r#"{"folders":{"inbox":"Inbox"},"newNotes":{"location":"current"}}"#,
    );
    assert_eq!(
        new_note_location_sourced(&root),
        (
            NewNoteLocation {
                location: "current".into(),
                folder: String::new()
            },
            config::SOURCE
        )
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
        new_note_location_sourced(&root),
        (
            NewNoteLocation {
                location: "root".into(),
                folder: String::new()
            },
            config::SOURCE
        )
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
fn daily_notes_config_comes_from_daily_notes_json() {
    let root = tmp("daily");
    assert_eq!(daily_notes_config(&root), DailyNotesConfig::default());
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    let file = root.join(".obsidian/daily-notes.json");
    fs::write(&file, "not json").unwrap();
    assert_eq!(daily_notes_config(&root), DailyNotesConfig::default());
    fs::write(&file, r#"{"folder":"","format":"","template":5}"#).unwrap();
    assert_eq!(daily_notes_config(&root), DailyNotesConfig::default());
    fs::write(
        &file,
        r#"{"folder":"/Journal\\Days/","format":"YYYY/MM/YYYY-MM-DD","template":"Templates/Daily"}"#,
    )
    .unwrap();
    assert_eq!(
        daily_notes_config(&root),
        DailyNotesConfig {
            folder: Some("Journal/Days".into()),
            format: Some("YYYY/MM/YYYY-MM-DD".into()),
            template: Some("Templates/Daily".into()),
        }
    );
}

#[test]
fn template_folder_comes_from_templates_json() {
    let root = tmp("tpl");
    assert_eq!(template_folder(&root), None);
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    let file = root.join(".obsidian/templates.json");
    fs::write(&file, "not json").unwrap();
    assert_eq!(template_folder(&root), None);
    fs::write(&file, r#"{"dateFormat":"YYYY"}"#).unwrap();
    assert_eq!(template_folder(&root), None);
    fs::write(&file, r#"{"folder":""}"#).unwrap();
    assert_eq!(template_folder(&root), None);
    fs::write(
        &file,
        r#"{"folder":"/Meta\\Templates/","dateFormat":"YYYY"}"#,
    )
    .unwrap();
    assert_eq!(template_folder(&root).as_deref(), Some("Meta/Templates"));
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
    assert!(create_dir(&root, &root).is_err());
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
        assert!(read_file(&root, &path).unwrap_err().contains("outside"));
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
        assert!(read_file(&root, &root.join(path))
            .unwrap_err()
            .contains("outside"));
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
