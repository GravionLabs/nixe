//! A vault can carry a committed symlink under the name of a temp file. No writer follows it.

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use crate::test_dir::TestDir;

const VICTIM: &str = "untouched";
const JSON: &str = "{}";

/// A vault and, outside of it, the file a planted link points to.
fn setup(name: &str) -> (TestDir, PathBuf, PathBuf) {
    let base = TestDir::new(&format!("nixe-symlink-{name}-"));
    let root = dunce::canonicalize(&base).unwrap();
    let vault = root.join("vault");
    let victim = root.join("victim");
    fs::create_dir_all(&vault).unwrap();
    fs::write(&victim, VICTIM).unwrap();
    (base, vault, victim)
}

fn plant(dir: &Path, temp_name: &str, victim: &Path) {
    fs::create_dir_all(dir).unwrap();
    symlink(victim, dir.join(temp_name)).unwrap();
}

fn assert_safe(target: &Path, victim: &Path) {
    assert_eq!(fs::read_to_string(victim).unwrap(), VICTIM);
    assert!(fs::symlink_metadata(target).unwrap().file_type().is_file());
}

#[test]
fn note() {
    let (_base, vault, victim) = setup("note");
    let note = vault.join("Note.md");
    plant(&vault, ".Note.md.nixe-tmp", &victim);
    super::write_text_file(&vault, &note, "text").unwrap();
    assert_safe(&note, &victim);
    assert_eq!(fs::read_to_string(&note).unwrap(), "text");
}

#[test]
fn bookmarks() {
    let (_base, vault, victim) = setup("bookmarks");
    plant(&vault.join(".nixe"), ".bookmarks.json.nixe-tmp", &victim);
    crate::bookmarks::write_vault(&vault, JSON).unwrap();
    assert_safe(&vault.join(".nixe/bookmarks.json"), &victim);
}

#[test]
fn searches() {
    let (_base, vault, victim) = setup("searches");
    plant(&vault.join(".nixe"), ".searches.json.nixe-tmp", &victim);
    crate::searches::write(&vault, JSON).unwrap();
    assert_safe(&vault.join(".nixe/searches.json"), &victim);
}

#[test]
fn settings() {
    let (_base, dir, victim) = setup("settings");
    plant(&dir, ".settings.json.nixe-tmp", &victim);
    crate::settings::write_settings(&dir, JSON).unwrap();
    assert_safe(&dir.join("settings.json"), &victim);
}

#[test]
fn folds() {
    let (_base, dir, victim) = setup("folds");
    plant(&dir, ".folds.json.nixe-tmp", &victim);
    crate::folds::write_folds(&dir, JSON).unwrap();
    assert_safe(&dir.join("folds.json"), &victim);
}

#[test]
fn saved_workspace() {
    let (_base, dir, victim) = setup("workspace");
    let workspace = crate::workspace::Workspace {
        name: "w".into(),
        roots: Vec::new(),
    };
    plant(&dir.join("workspaces"), ".w.nixe-tmp", &victim);
    crate::workspace::save(&dir, &workspace).unwrap();
    assert_safe(&dir.join("workspaces/w.json"), &victim);
}

#[test]
fn import_of_obsidian_settings() {
    let (_base, vault, victim) = setup("import");
    fs::create_dir_all(vault.join(".obsidian")).unwrap();
    fs::write(
        vault.join(".obsidian/app.json"),
        r#"{"attachmentFolderPath":"files"}"#,
    )
    .unwrap();
    plant(&vault.join(".nixe"), ".config.json.nixe-tmp", &victim);
    crate::vault::import::import_obsidian(&vault);
    assert_safe(&vault.join(".nixe/config.json"), &victim);
}

/// The sites without a test of their own use the same helper: nothing else names a temp file.
#[test]
fn only_the_shared_writer_names_a_temp_file() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut dirs = vec![src.clone()];
    let mut found = Vec::new();
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                dirs.push(path);
                continue;
            }
            let file = path
                .strip_prefix(&src)
                .unwrap()
                .to_string_lossy()
                .into_owned();
            if !file.ends_with(".rs") || file.starts_with("write") || file.contains("test") {
                continue;
            }
            let text = fs::read_to_string(&path).unwrap();
            let code = text.split("#[cfg(test)]\nmod ").next().unwrap();
            for (nr, line) in code.lines().enumerate() {
                let builds = line.contains("nixe-tmp\"") || line.contains(".nixe-tmp\")");
                if builds
                    && !line.contains("OWN_TEMP_SUFFIX")
                    && !line.contains("ends_with")
                    && !line.contains(".*.nixe-tmp")
                {
                    found.push(format!("{file}:{}", nr + 1));
                }
            }
        }
    }
    found.sort();
    assert!(found.is_empty(), "own temp file names: {found:?}");
}
