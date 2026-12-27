use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::test_dir::TestDir;
use crate::vault;
use crate::workspace::test_support::{device, temp_dir, two_roots, write, NONE};
use crate::workspace::{delete, list, load, save};

fn vault_with_folder() -> (TestDir, PathBuf, PathBuf, Locations) {
    let dir = TestDir::new("nixe-vault-ws-");
    let (vault, books) = (dir.join("vault"), dir.join("home/books"));
    fs::create_dir_all(&vault).unwrap();
    fs::create_dir_all(&books).unwrap();
    let locations = Locations {
        home: Some(dir.join("home")),
        ..Locations::default()
    };
    (dir, vault, books, locations)
}

#[test]
fn the_folders_of_a_vault_round_trip_without_device_paths() {
    let (_dir, vault, _books, locations) = vault_with_folder();
    assert_eq!(load_vault(&vault, &locations), Ok(None));
    let mut ws = Workspace {
        name: String::new(),
        roots: Vec::new(),
    };
    ws.add_root(&vault, &locations).unwrap();
    ws.add_root(Path::new("$Home/books"), &locations).unwrap();
    save_vault(&vault, &ws).unwrap();

    let text = fs::read_to_string(vault.join(".nixe/workspace.json")).unwrap();
    assert!(text.contains("\"$Home/books\""), "{text}");
    assert!(text.contains("\"path\": \".\""), "{text}");
    assert!(!text.contains(&slashes(&vault)), "{text}");
    assert_eq!(load_vault(&vault, &locations), Ok(Some(ws)));
}

#[test]
fn a_vault_without_further_folders_keeps_no_file_unless_it_is_renamed() {
    let (_dir, vault, books, locations) = vault_with_folder();
    let file = vault.join(".nixe/workspace.json");
    let mut ws = Workspace {
        name: String::new(),
        roots: Vec::new(),
    };
    ws.add_root(&vault, &locations).unwrap();
    save_vault(&vault, &ws).unwrap();
    assert!(!file.exists());
    let added = ws.add_root(&books, &locations).unwrap();
    save_vault(&vault, &ws).unwrap();
    assert!(file.is_file());
    ws.remove_root(&added.path);
    save_vault(&vault, &ws).unwrap();
    assert!(!file.exists());
    let own = ws.roots[0].path.clone();
    ws.rename_root(&own, "Mine").unwrap();
    save_vault(&vault, &ws).unwrap();
    assert!(file.is_file());
}

#[test]
fn a_damaged_vault_file_is_an_error_and_is_not_replaced() {
    let (_dir, vault, books, locations) = vault_with_folder();
    fs::create_dir_all(vault.join(".nixe")).unwrap();
    let file = vault.join(".nixe/workspace.json");
    fs::write(&file, "<<<<<<< conflict").unwrap();
    assert!(load_vault(&vault, &locations).is_err());
    let mut ws = Workspace {
        name: String::new(),
        roots: Vec::new(),
    };
    ws.add_root(&books, &locations).unwrap();
    assert!(save_vault(&vault, &ws).is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), "<<<<<<< conflict");
}

#[test]
fn a_workspace_is_saved_listed_loaded_and_deleted_without_touching_the_folders() {
    let (_base, a, b, ws) = two_roots("save");
    let snapshot = |p: &Path| vault::list_vault_files(p);
    let (before_a, before_b) = (snapshot(&a), snapshot(&b));
    let app = temp_dir("save-app");
    assert!(list(&app).is_empty());
    save(&app, &ws).unwrap();
    save(&app, &Workspace::new("Another").unwrap()).unwrap();
    assert_eq!(list(&app), vec!["Another", "both"]);
    assert_eq!(load(&app, "both", &NONE).unwrap(), ws);
    assert!(app.join("workspaces/both.json").is_file());
    assert_eq!((snapshot(&a), snapshot(&b)), (before_a, before_b));
    delete(&app, "both").unwrap();
    delete(&app, "both").unwrap();
    assert_eq!(list(&app), vec!["Another"]);
    assert!(load(&app, "both", &NONE).is_err());
}

#[test]
fn refuses_names_that_are_no_file_names() {
    for name in [
        "", " ", "../x", "a/b", "a\\b", ".hidden", "a:b", "nul", "Com1.x", "end.",
    ] {
        assert!(Workspace::new(name).is_err(), "{name}");
    }
    let app = temp_dir("names");
    assert!(load(&app, "../settings", &NONE).is_err());
    assert!(delete(&app, "../settings").is_err());
}

#[test]
fn a_template_root_loads_resolved_and_saves_the_template_again() {
    let base = temp_dir("template");
    let loc = device(&base);
    write(&base.join("home"), "x/Note.md", "hi");
    let app = temp_dir("template-app");
    let mut ws = Workspace::new("t").unwrap();
    let added = ws.add_root(Path::new("$Home/x"), &loc).unwrap();
    assert_eq!(added.template.as_deref(), Some("$Home/x"));
    assert_eq!(added.path, slashes(&base.join("home/x")));
    save(&app, &ws).unwrap();
    let file = fs::read_to_string(app.join("workspaces/t.json")).unwrap();
    assert!(file.contains("\"$Home/x\""));
    assert!(!file.contains("template"));
    assert!(!file.contains(base.to_str().unwrap()));
    let loaded = load(&app, "t", &loc).unwrap();
    assert_eq!(loaded, ws);
    // Another device: same file, other home.
    let other = temp_dir("template-other");
    let there = load(&app, "t", &device(&other)).unwrap();
    assert_eq!(there.roots[0].path, slashes(&other.join("home/x")));
    save(&app, &there).unwrap();
    assert_eq!(
        fs::read_to_string(app.join("workspaces/t.json")).unwrap(),
        file
    );
}

#[test]
fn a_root_with_an_unresolved_variable_is_kept_and_saved_unchanged() {
    let app = temp_dir("unresolved");
    let dir = app.join("workspaces");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("u.json"),
        r#"{"name":"u","roots":[{"path":"$Nope/x","name":"x","kind":"folder"}]}"#,
    )
    .unwrap();
    let ws = load(&app, "u", &NONE).unwrap();
    assert_eq!(ws.roots[0].path, "$Nope/x");
    save(&app, &ws).unwrap();
    let file = fs::read_to_string(dir.join("u.json")).unwrap();
    assert!(file.contains("\"$Nope/x\""));
}

#[test]
fn old_workspace_files_without_a_template_load_unchanged() {
    let base = temp_dir("old");
    let app = temp_dir("old-app");
    let dir = app.join("workspaces");
    fs::create_dir_all(&dir).unwrap();
    let path = slashes(&base);
    fs::write(
        dir.join("o.json"),
        format!(r#"{{"name":"o","roots":[{{"path":"{path}","name":"base","kind":"folder"}}]}}"#),
    )
    .unwrap();
    let ws = load(&app, "o", &device(&base)).unwrap();
    assert_eq!(ws.roots[0].path, path);
    assert_eq!(ws.roots[0].template, None);
}

#[test]
fn the_workspace_files_are_read_and_written_byte_for_byte() {
    const SAVED: &str = r#"{
  "name": "b",
  "roots": [
    {
      "path": "$Home/x",
      "name": "x",
      "kind": "folder"
    },
    {
      "path": "/nowhere/wiki",
      "name": "Wiki",
      "kind": "wiki"
    }
  ]
}"#;
    const IN_VAULT: &str = r#"{
  "name": "",
  "roots": [
    {
      "path": ".",
      "name": "Mine",
      "kind": "obsidian"
    },
    {
      "path": "$Home/x",
      "name": "x",
      "kind": "folder"
    }
  ]
}"#;
    let base = temp_dir("bytes");
    let loc = device(&base);
    let file = base.join("workspaces/b.json");
    write(&base, "workspaces/b.json", SAVED);
    let ws = load(&base, "b", &loc).unwrap();
    fs::remove_file(&file).unwrap();
    save(&base, &ws).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), SAVED);

    let vault = base.join("vault");
    let file = vault.join(".nixe").join(VAULT_FILE);
    write(&vault, ".nixe/workspace.json", IN_VAULT);
    let ws = load_vault(&vault, &loc).unwrap().unwrap();
    fs::remove_file(&file).unwrap();
    save_vault(&vault, &ws).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), IN_VAULT);
}
