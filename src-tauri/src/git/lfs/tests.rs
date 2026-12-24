use std::fs;
use std::path::Path;

use git2::Repository;
use sha2::{Digest, Sha256};

use crate::command_error::ErrorCode;
use crate::git::test_support::{repo_with_commit, temp};
use crate::git::*;
use crate::test_dir::TestDir;

const ATTRIBUTES: &str = "*.png filter=lfs diff=lfs merge=lfs -text\n";
const RAW: &[u8] = b"\x89PNG raw content";

/// The LFS pointer of `content`, as Git with LFS stores it.
fn pointer_of(content: &[u8]) -> String {
    let hash: String = Sha256::digest(content)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!(
        "version https://git-lfs.github.com/spec/v1\noid sha256:{hash}\nsize {}\n",
        content.len()
    )
}

/// A vault with the attributes of LFS and `old.png` committed as a pointer.
fn lfs_vault(name: &str) -> (TestDir, Git2Backend) {
    let (dir, backend) = repo_with_commit(name);
    fs::write(dir.join(".gitattributes"), ATTRIBUTES).unwrap();
    fs::write(dir.join("old.png"), pointer_of(RAW)).unwrap();
    backend.commit(Some("lfs"), None).unwrap();
    (dir, backend)
}

/// The content of `path` in the tree of HEAD.
fn in_head(dir: &Path, path: &str) -> Option<Vec<u8>> {
    let repo = Repository::open(dir).unwrap();
    let tree = repo.head().unwrap().peel_to_tree().unwrap();
    let entry = tree.get_path(Path::new(path)).ok()?;
    let content = repo.find_blob(entry.id()).unwrap().content().to_vec();
    Some(content)
}

fn head(dir: &Path) -> git2::Oid {
    Repository::open(dir)
        .unwrap()
        .head()
        .unwrap()
        .target()
        .unwrap()
}

/// The changes of the status as `(path, left out)`.
fn changes(backend: &Git2Backend) -> Vec<(String, bool)> {
    backend
        .status()
        .unwrap()
        .changes
        .into_iter()
        .map(|c| (c.path, c.lfs))
        .collect()
}

fn change(path: &str, lfs: bool) -> (String, bool) {
    (path.to_owned(), lfs)
}

#[test]
fn a_commit_leaves_out_changed_and_new_lfs_files_and_takes_the_rest() {
    let (dir, backend) = lfs_vault("lfs-all");
    fs::write(dir.join("old.png"), "changed raw").unwrap();
    fs::write(dir.join("new.png"), RAW).unwrap();
    fs::write(dir.join("a.md"), "changed note").unwrap();
    assert_eq!(
        changes(&backend),
        vec![
            change("a.md", false),
            change("new.png", true),
            change("old.png", true)
        ]
    );

    backend.commit(Some("notes"), None).unwrap();

    assert_eq!(in_head(&dir, "a.md").unwrap(), b"changed note");
    assert_eq!(
        in_head(&dir, "old.png").unwrap(),
        pointer_of(RAW).as_bytes()
    );
    assert_eq!(in_head(&dir, "new.png"), None);
    assert_eq!(fs::read(dir.join("old.png")).unwrap(), b"changed raw");
    assert_eq!(fs::read(dir.join("new.png")).unwrap(), RAW);
    assert_eq!(backend.left_out().unwrap(), vec!["new.png", "old.png"]);
}

#[test]
fn a_commit_of_lfs_changes_alone_makes_no_commit_and_says_why() {
    let (dir, backend) = lfs_vault("lfs-only");
    fs::write(dir.join("new.png"), RAW).unwrap();
    let before = head(&dir);

    let chosen = ["new.png".to_string()];
    for err in [
        backend.commit(None, None).unwrap_err(),
        backend.commit_paths(&chosen, None, None).unwrap_err(),
    ] {
        assert_eq!(err.code, ErrorCode::NothingToSave);
        assert_eq!(err.params["lfs"], "new.png");
        assert!(err.detail.contains("Git LFS"), "{}", err.detail);
    }
    assert_eq!(head(&dir), before);
    // Without an LFS file the reason is the plain one.
    fs::remove_file(dir.join("new.png")).unwrap();
    assert!(backend.commit(None, None).unwrap_err().params.is_empty());
}

#[test]
fn a_commit_of_chosen_files_leaves_out_the_lfs_one() {
    let (dir, backend) = lfs_vault("lfs-paths");
    fs::write(dir.join("old.png"), "changed raw").unwrap();
    fs::write(dir.join("a.md"), "changed note").unwrap();

    let paths = ["old.png".to_string(), "a.md".to_string()];
    backend.commit_paths(&paths, None, None).unwrap();

    assert_eq!(in_head(&dir, "a.md").unwrap(), b"changed note");
    assert_eq!(
        in_head(&dir, "old.png").unwrap(),
        pointer_of(RAW).as_bytes()
    );
    assert_eq!(fs::read(dir.join("old.png")).unwrap(), b"changed raw");
}

#[test]
fn a_deletion_and_a_pointer_are_committed() {
    let (dir, backend) = lfs_vault("lfs-delete");
    fs::rename(dir.join("old.png"), dir.join("moved.png")).unwrap();

    backend.commit(None, None).unwrap();

    assert_eq!(in_head(&dir, "old.png"), None);
    assert_eq!(
        in_head(&dir, "moved.png").unwrap(),
        pointer_of(RAW).as_bytes()
    );
}

#[test]
fn the_content_of_a_committed_pointer_is_no_change() {
    let (dir, backend) = lfs_vault("lfs-clean");
    // As Git with LFS checks it out; the times differ from the index.
    fs::write(dir.join("old.png"), RAW).unwrap();

    assert_eq!(changes(&backend), vec![]);
    assert!(backend.commit(None, None).unwrap_err().params.is_empty());
}

#[test]
fn what_is_staged_keeps_a_pointer_and_loses_raw_content() {
    let (dir, backend) = lfs_vault("lfs-staged");
    let repo = Repository::open(&*dir).unwrap();
    // `git add` without Git LFS stages the raw content, with it the pointer.
    fs::write(dir.join("old.png"), "raw by git add").unwrap();
    fs::write(dir.join("new.png"), "new raw").unwrap();
    fs::write(dir.join("kept.png"), pointer_of(b"kept")).unwrap();
    let mut index = repo.index().unwrap();
    for path in ["old.png", "new.png", "kept.png"] {
        index.add_path(Path::new(path)).unwrap();
    }
    index.write().unwrap();
    // The working tree holds the content, as with Git LFS.
    fs::write(dir.join("kept.png"), "kept").unwrap();
    assert!(changes(&backend).contains(&change("kept.png", false)));

    backend.commit(None, None).unwrap();

    assert_eq!(
        in_head(&dir, "old.png").unwrap(),
        pointer_of(RAW).as_bytes()
    );
    assert_eq!(in_head(&dir, "new.png"), None);
    assert_eq!(
        in_head(&dir, "kept.png").unwrap(),
        pointer_of(b"kept").as_bytes()
    );
    assert_eq!(fs::read(dir.join("new.png")).unwrap(), b"new raw");
}

#[test]
fn discard_and_restore_refuse_an_lfs_file_and_keep_it() {
    let (dir, _backend) = lfs_vault("lfs-discard");
    fs::write(dir.join("old.png"), "changed raw").unwrap();
    fs::write(dir.join("new.png"), RAW).unwrap();
    let before = head(&dir);

    for path in ["old.png", "new.png"] {
        let err = discard_note(&dir, path, None).unwrap_err();
        assert_eq!(err.code, ErrorCode::LfsFile);
        assert_eq!(err.params["path"], path);
    }
    let err = restore_note(&dir, "old.png", "old.png", "HEAD", None).unwrap_err();
    assert_eq!(err.code, ErrorCode::LfsFile);
    assert_eq!(head(&dir), before);
    assert_eq!(fs::read(dir.join("old.png")).unwrap(), b"changed raw");
    assert_eq!(fs::read(dir.join("new.png")).unwrap(), RAW);
}

#[test]
fn a_new_vault_leaves_its_lfs_files_out_of_the_first_commit() {
    let dir = temp("lfs-init");
    fs::write(dir.join(".gitattributes"), ATTRIBUTES).unwrap();
    fs::write(dir.join("new.png"), RAW).unwrap();
    let id = Identity {
        name: "N".into(),
        email: "n@n".into(),
    };

    init_vault(&dir, None, Some(&id)).unwrap();

    assert_eq!(in_head(&dir, "new.png"), None);
    assert!(in_head(&dir, ".gitattributes").is_some());
}

#[test]
fn a_partial_save_commits_a_pointer_that_git_lfs_staged() {
    for with_note in [false, true] {
        let (dir, _) = lfs_vault("lfs-partial-staged");
        // As `git add` with Git LFS leaves it: the pointer in the index, the content on disk.
        fs::write(dir.join("kept.png"), pointer_of(RAW)).unwrap();
        let repo = Repository::open(&*dir).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("kept.png")).unwrap();
        index.write().unwrap();
        fs::write(dir.join("kept.png"), RAW).unwrap();
        let mut paths = vec!["kept.png".to_owned()];
        if with_note {
            fs::write(dir.join("a.md"), "changed note").unwrap();
            paths.push("a.md".to_owned());
        }
        // Opened anew, as for every commit: it reads the index written above.
        let backend = Git2Backend::open(&dir).unwrap();

        backend.commit_paths(&paths, Some("partial"), None).unwrap();

        assert_eq!(
            in_head(&dir, "kept.png"),
            Some(pointer_of(RAW).into_bytes())
        );
        assert_eq!(fs::read(dir.join("kept.png")).unwrap(), RAW);
        assert_eq!(changes(&backend), vec![]);
    }
}
