//! Regression tests of GHSA-rp85-wvxh-r8x6: the core decides what the webview may touch.

use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::test_dir::TestDir;

/// A base folder with `vault/`, `loose/` and `secret/`.
fn setup(name: &str) -> (TestDir, PathBuf) {
    let dir = TestDir::new(&format!("nixe-access-{name}-"));
    let root = dunce::canonicalize(&dir).unwrap();
    for folder in ["vault", "loose/img", "loose/.ssh", "secret"] {
        fs::create_dir_all(root.join(folder)).unwrap();
    }
    for file in [
        "vault/a.md",
        "loose/note.md",
        "loose/img/a.png",
        "loose/.ssh/a.png",
        "loose/key.pem",
        "secret/s.md",
        "secret/.zshrc",
    ] {
        fs::write(root.join(file), "x").unwrap();
    }
    (dir, root)
}

#[test]
fn nothing_is_open_before_the_user_chose_it() {
    let (_dir, root) = setup("empty");
    let access = Access::default();
    assert!(access.readable(&root.join("vault/a.md")).is_err());
    assert!(!access.covers_folder(&root.join("vault")));
    assert!(access.may_export_to(&root.join("vault/x.html")).is_err());
    assert!(!access.terminal_enabled());
}

#[test]
fn a_chosen_folder_opens_what_lies_in_it_and_nothing_else() {
    let (_dir, root) = setup("folder");
    let access = Access::default();
    access.grant(&root.join("vault"));
    assert!(access.readable(&root.join("vault/a.md")).is_ok());
    assert!(access.readable(&root.join("vault/new.md")).is_ok());
    assert!(access.covers_folder(&root.join("vault")));
    assert!(access.readable(&root.join("secret/.zshrc")).is_err());
    assert!(access.readable(&root.join("vault/../secret/s.md")).is_err());
    assert!(access
        .readable(&root.join("vault/no/../../secret/s.md"))
        .is_err());
    assert!(access.readable(Path::new("a.md")).is_err());
}

#[cfg(unix)]
#[test]
fn a_link_that_leaves_the_chosen_folder_is_refused() {
    let (_dir, root) = setup("link");
    std::os::unix::fs::symlink(root.join("secret/s.md"), root.join("vault/link.md")).unwrap();
    std::os::unix::fs::symlink(root.join("secret"), root.join("vault/out")).unwrap();
    let access = Access::default();
    access.grant(&root.join("vault"));
    assert!(access.readable(&root.join("vault/link.md")).is_err());
    assert!(!access.covers_folder(&root.join("vault/out")));
}

#[test]
fn a_chosen_note_opens_the_documents_next_to_it() {
    let (_dir, root) = setup("note");
    let access = Access::default();
    access.grant(&root.join("loose/note.md"));
    assert!(access.readable(&root.join("loose/note.md")).is_ok());
    assert!(access.readable(&root.join("loose/img/a.png")).is_ok());
    assert!(access.readable(&root.join("loose/key.pem")).is_err());
    assert!(access.readable(&root.join("loose/.ssh/a.png")).is_err());
    assert!(access.readable(&root.join("secret/s.md")).is_err());
    assert!(!access.covers_folder(&root.join("loose")));
    // An image on its own opens only itself.
    let other = Access::default();
    other.grant(&root.join("loose/img/a.png"));
    assert!(other.readable(&root.join("loose/note.md")).is_err());
}

#[test]
fn a_note_of_a_wiki_opens_the_attachments_at_its_root() {
    let (_dir, root) = setup("wiki");
    for folder in ["wiki/.attachments", "wiki/Sub"] {
        fs::create_dir_all(root.join(folder)).unwrap();
    }
    for file in [
        "wiki/.order",
        "wiki/Sub/.order",
        "wiki/Sub/p.md",
        "wiki/.attachments/a.png",
    ] {
        fs::write(root.join(file), "x").unwrap();
    }
    let access = Access::default();
    access.grant(&root.join("wiki/Sub/p.md"));
    assert!(access
        .readable(&root.join("wiki/.attachments/a.png"))
        .is_ok());
    assert!(access.readable(&root.join("secret/s.md")).is_err());
}

#[test]
fn a_unc_path_is_refused_unless_the_share_was_chosen() {
    let access = Access::default();
    for path in [
        "\\\\host\\share\\x.png",
        "//host/share/x.png",
        "\\\\?\\UNC\\host\\share\\x.png",
        "\\\\.\\pipe\\x",
        "\\??\\UNC\\host\\share\\x.png",
        "/??/UNC/host/share/x.png",
        "\\??\\Volume{0}\\x.png",
    ] {
        assert!(!access.may_probe(Path::new(path)), "{path}");
        assert!(access.readable(Path::new(path)).is_err(), "{path}");
    }
    assert!(access.may_probe(Path::new("\\\\?\\C:\\notes")));
    access
        .lock()
        .stored
        .folders
        .insert("\\\\?\\UNC\\nas\\notes".into());
    assert!(access.may_probe(Path::new("\\\\nas\\notes\\a.md")));
    assert!(!access.may_probe(Path::new("\\\\nas\\notes\\..\\other\\a.md")));
    assert!(!access.may_probe(Path::new("\\\\nas\\other\\a.md")));
}

#[test]
fn an_export_goes_only_to_a_file_the_user_named() {
    let (_dir, root) = setup("export");
    let access = Access::default();
    access.grant(&root.join("vault"));
    assert!(access.may_export_to(&root.join("vault/a.md")).is_err());
    assert!(access.may_export_to(&root.join("vault/x.html")).is_err());
    // A save dialog: the file is recorded before it exists.
    access.grant(&root.join("secret/x.html"));
    assert!(access.may_export_to(&root.join("secret/x.html")).is_ok());
    // A file picked to be opened is no export target.
    access.grant(&root.join("loose/note.md"));
    assert!(access.may_export_to(&root.join("loose/note.md")).is_err());
    access.grant_output(&root.join("secret/out.txt"));
    assert!(access.may_export_to(&root.join("secret/out.txt")).is_ok());
}

#[test]
fn grants_are_kept_and_the_settings_are_taken_over_once() {
    let (_dir, root) = setup("kept");
    let data = root.join("data");
    let settings = serde_json::json!({
        "lastFolder": root.join("vault"),
        "recentVaults": ["/", root],
        "terminalEnabled": true,
    })
    .to_string();
    let home = root.join("loose");
    let first = Access::default();
    first.load(&data, || from_settings(Some(&settings), Some(&home)));
    assert!(first.covers_folder(&root.join("vault")));
    assert!(!first.covers_folder(&root.join("secret")));
    assert!(first.terminal_enabled());
    first.set_terminal(false);
    first.grant(&root.join("secret/s.md"));

    let second = Access::default();
    second.load(&data, || unreachable!("the file exists"));
    assert!(second.covers_folder(&root.join("vault")));
    assert!(second.readable(&root.join("secret/s.md")).is_ok());
    assert!(!second.terminal_enabled());
    assert!(holds_grants(&data));
}

#[test]
fn the_asset_protocol_starts_with_an_empty_scope() {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let scope = &config["app"]["security"]["assetProtocol"]["scope"];
    assert_eq!(scope["allow"], serde_json::json!([]));
}

#[test]
fn a_note_at_or_above_the_home_folder_opens_nothing_beside_it() {
    let (_dir, root) = setup("broad");
    for folder in ["home/me/Documents", "home/other"] {
        fs::create_dir_all(root.join(folder)).unwrap();
    }
    for file in [
        "home/me/note.md",
        "home/me/Documents/d.md",
        "home/note.md",
        "home/other/o.md",
    ] {
        fs::write(root.join(file), "x").unwrap();
    }
    for note in ["home/me/note.md", "home/note.md"] {
        let access = Access::default();
        access.set_home(Some(&root.join("home/me")));
        access.grant(&root.join(note));
        assert!(access.readable(&root.join(note)).is_ok());
        for other in ["home/me/Documents/d.md", "home/other/o.md"] {
            assert!(
                access.readable(&root.join(other)).is_err(),
                "{note} {other}"
            );
        }
    }
}

#[test]
fn a_wiki_that_starts_at_the_home_folder_opens_only_the_folder_of_the_note() {
    let (_dir, root) = setup("broad-wiki");
    fs::create_dir_all(root.join("home/Sub")).unwrap();
    for file in [
        "home/.order",
        "home/Sub/.order",
        "home/Sub/p.md",
        "home/Sub/q.md",
        "home/x.md",
    ] {
        fs::write(root.join(file), "x").unwrap();
    }
    let access = Access::default();
    access.set_home(Some(&root.join("home")));
    access.grant(&root.join("home/Sub/p.md"));
    assert!(access.readable(&root.join("home/Sub/q.md")).is_ok());
    assert!(access.readable(&root.join("home/x.md")).is_err());
}

#[cfg(unix)]
#[test]
fn a_question_names_the_real_folder_and_never_the_home_folder_or_above() {
    let (_dir, root) = setup("question");
    fs::create_dir_all(root.join("home/me/notes")).unwrap();
    std::os::unix::fs::symlink(root.join("secret"), root.join("home/me/notes/link")).unwrap();
    std::os::unix::fs::symlink(root.join("home"), root.join("vault/up")).unwrap();
    let access = Access::default();
    access.set_home(Some(&root.join("home/me")));
    assert_eq!(
        access.folder_question(&root.join("home/me/notes/link")),
        FolderQuestion::Ask(root.join("secret"))
    );
    for broad in [
        PathBuf::from("/"),
        root.join("home"),
        root.join("home/me"),
        root.join("vault/up"),
        root.join("home/me/notes/.."),
    ] {
        assert_eq!(
            access.folder_question(&broad),
            FolderQuestion::Refused,
            "{}",
            broad.display()
        );
    }
    // Chosen in a dialog, it is open without a question.
    access.grant(&root.join("home/me"));
    assert_eq!(
        access.folder_question(&root.join("home/me")),
        FolderQuestion::Granted
    );
}
