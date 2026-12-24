//! A shared vault can carry a symlink under the name of a file that Nixe writes. No writer of the
//! core writes through it.

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use git2::Repository;

use crate::git;
use crate::test_dir::TestDir;

const VICTIM: &str = "untouched";

/// A vault and, outside of it, a folder with a file a planted link points to.
fn setup(name: &str) -> (TestDir, PathBuf, PathBuf) {
    let base = TestDir::new(&format!("nixe-planted-{name}-"));
    let root = dunce::canonicalize(&base).unwrap();
    let vault = root.join("vault");
    let victim = root.join("outside").join("victim");
    fs::create_dir_all(&vault).unwrap();
    fs::create_dir_all(root.join("outside")).unwrap();
    fs::write(&victim, VICTIM).unwrap();
    (base, vault, victim)
}

fn assert_untouched(victim: &Path) {
    assert_eq!(fs::read_to_string(victim).unwrap(), VICTIM);
    assert_eq!(fs::read_dir(victim.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn a_resolved_conflict() {
    let (_base, vault, victim) = setup("conflict");
    let original = vault.join("Note.md");
    let copy = vault.join("Note (conflict 2026-01-02 mac).md");
    symlink(&victim, &original).unwrap();
    fs::write(&copy, "theirs").unwrap();
    let _ = crate::conflict::resolve(&vault, &copy, crate::conflict::Keep::This);
    assert_untouched(&victim);
}

#[test]
fn the_dismissed_gitignore_hint() {
    let (_base, vault, victim) = setup("dismiss");
    fs::create_dir_all(vault.join(".nixe/local")).unwrap();
    symlink(&victim, vault.join(".nixe/local/gitignore-hint-dismissed")).unwrap();
    let _ = git::gitignore_dismiss(&vault);
    assert_untouched(&victim);
}

#[test]
fn the_folder_of_the_dismissed_gitignore_hint() {
    let (_base, vault, victim) = setup("dismiss-dir");
    symlink(victim.parent().unwrap(), vault.join(".nixe")).unwrap();
    let _ = git::gitignore_dismiss(&vault);
    assert_untouched(&victim);
}

#[test]
fn an_appended_gitignore() {
    let (_base, vault, victim) = setup("append");
    symlink(&victim, vault.join(".gitignore")).unwrap();
    let _ = git::gitignore_ensure(&vault, "Links/.archive");
    assert_untouched(&victim);
}

#[test]
fn the_gitignore_of_a_new_repository() {
    let (_base, vault, victim) = setup("init");
    let missing = victim.with_file_name("new-file");
    symlink(&missing, vault.join(".gitignore")).unwrap();
    let identity = git::Identity {
        name: "A".into(),
        email: "a@example.com".into(),
    };
    let _ = git::init_vault(&vault, None, Some(&identity));
    assert!(!missing.exists());
}

#[test]
fn exported_links_and_files() {
    let (_base, vault, victim) = setup("export");
    let out = vault.join("links.html");
    symlink(&victim, &out).unwrap();
    crate::commands::export::write_export(&out, b"<p>x</p>").unwrap();
    assert_untouched(&victim);
    assert_eq!(fs::read_to_string(&out).unwrap(), "<p>x</p>");
}

#[test]
fn an_exported_site() {
    let (_base, vault, victim) = setup("site");
    let out = vault.join("out");
    fs::create_dir_all(&out).unwrap();
    fs::write(vault.join("Index.md"), "![a](img/a.png)\n").unwrap();
    fs::create_dir_all(vault.join("img")).unwrap();
    fs::write(vault.join("img/a.png"), "png").unwrap();
    symlink(&victim, out.join("index.html")).unwrap();
    symlink(victim.parent().unwrap(), out.join("img")).unwrap();
    let _ = crate::site::export_site(&crate::site::SiteOptions {
        root: vault.clone(),
        folder: vault,
        out,
        exclude: Vec::new(),
    });
    assert_untouched(&victim);
}

/// A repository whose one commit holds `note.md`.
fn committed(vault: &Path) {
    let repo = Repository::init(vault).unwrap();
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "A").unwrap();
    config.set_str("user.email", "a@example.com").unwrap();
    fs::write(vault.join("note.md"), "saved").unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(Path::new("note.md")).unwrap();
    index.write().unwrap();
    let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
    let sig = repo.signature().unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
        .unwrap();
}

#[test]
fn a_discarded_note() {
    let (_base, vault, victim) = setup("discard");
    committed(&vault);
    fs::remove_file(vault.join("note.md")).unwrap();
    symlink(&victim, vault.join("note.md")).unwrap();
    let _ = git::discard_note(&vault, "note.md", None);
    assert_untouched(&victim);
}

#[test]
fn a_restored_note() {
    let (_base, vault, victim) = setup("restore");
    committed(&vault);
    fs::remove_file(vault.join("note.md")).unwrap();
    symlink(&victim, vault.join("note.md")).unwrap();
    let _ = git::restore_note(&vault, "note.md", "note.md", "HEAD", None);
    assert_untouched(&victim);
}

#[test]
fn the_state_of_a_review() {
    let (_base, vault, victim) = setup("review");
    committed(&vault);
    symlink(victim.parent().unwrap(), vault.join(".git/nixe-review")).unwrap();
    let _ = crate::review::review_state_save(&vault, "victim", Some("{}"));
    assert_untouched(&victim);
}

/// The folder `rel` of the vault is a link to the folder of the victim.
fn link_folder(vault: &Path, rel: &str, victim: &Path) {
    let link = vault.join(rel);
    fs::create_dir_all(link.parent().unwrap()).unwrap();
    symlink(victim.parent().unwrap(), link).unwrap();
}

#[test]
fn the_folder_of_the_bookmarks() {
    let (_base, vault, victim) = setup("bookmarks-dir");
    link_folder(&vault, ".nixe", &victim);
    assert!(crate::bookmarks::write_vault(&vault, "{}").is_err());
    assert_untouched(&victim);
}

#[test]
fn the_folder_of_the_saved_searches() {
    let (_base, vault, victim) = setup("searches-dir");
    link_folder(&vault, ".nixe", &victim);
    assert!(crate::searches::write(&vault, "{}").is_err());
    assert_untouched(&victim);
}

#[test]
fn the_folder_of_the_workspace_of_a_vault() {
    let (_base, vault, victim) = setup("workspace-dir");
    link_folder(&vault, ".nixe", &victim);
    let stored = victim.with_file_name("workspace.json");
    let ws = crate::workspace::Workspace {
        name: String::new(),
        roots: Vec::new(),
    };
    // Nothing to keep: the file is removed, but not the one behind the link.
    fs::write(&stored, r#"{"name":"","roots":[]}"#).unwrap();
    assert!(crate::workspace::save_vault(&vault, &ws).is_err());
    assert!(stored.is_file());
}

#[test]
fn the_folder_of_the_reading_positions() {
    let (_base, vault, victim) = setup("position-dir");
    link_folder(&vault, ".nixe", &victim);
    let kind = crate::reading::Kind::Pdf;
    assert!(crate::reading::write_position(&vault, kind, "V:a.pdf", "{}").is_err());
    assert_untouched(&victim);
}

#[test]
fn the_folder_of_the_plugin_settings() {
    let (_base, vault, victim) = setup("plugin-dir");
    link_folder(&vault, ".nixe/plugins/p", &victim);
    let key = dunce::canonicalize(&vault).unwrap();
    let key = key.to_string_lossy();
    assert!(crate::plugins::data_save_with(&vault, &key, "p", "{}").is_err());
    assert_untouched(&victim);
}

#[test]
fn the_folder_of_the_imported_settings() {
    let (_base, vault, victim) = setup("import-dir");
    link_folder(&vault, ".nixe", &victim);
    fs::create_dir_all(vault.join(".obsidian")).unwrap();
    fs::write(
        vault.join(".obsidian/app.json"),
        r#"{"attachmentFolderPath":"files"}"#,
    )
    .unwrap();
    crate::vault::import::import_obsidian(&vault);
    assert_untouched(&victim);
}

#[test]
fn the_folder_of_the_highlights() {
    let (_base, vault, victim) = setup("highlights-dir");
    link_folder(&vault, ".nixe", &victim);
    let new = crate::highlights::NewHighlight {
        kind: Some(crate::highlights::Kind::Pdf),
        root: "V".into(),
        path: "a.pdf".into(),
        cfi: None,
        url: None,
        page: Some(1),
        prefix: None,
        suffix: None,
        quote: "q".into(),
        comment: String::new(),
    };
    assert!(crate::highlights::add(&vault, new).is_err());
    assert_untouched(&victim);
}
