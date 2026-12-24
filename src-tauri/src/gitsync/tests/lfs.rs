//! A sync of a vault that uses Git LFS (#1854).

use sha2::{Digest, Sha256};

use super::*;

const RAW: &str = "local raw content";

/// `b` with the attributes of LFS committed and pushed, and `a` cloned from it.
fn lfs_pair(name: &str) -> (Vec<TestDir>, std::path::PathBuf, std::path::PathBuf) {
    let (dirs, a, b) = pair(name);
    fs::write(a.join(".gitattributes"), "*.png filter=lfs -text\n").unwrap();
    fs::write(a.join("old.png"), "old").unwrap();
    // `commit_all` adds as Git without LFS does: `old.png` is a plain blob in the history.
    commit_all(&a, "lfs").unwrap();
    push(&a, None).unwrap();
    pull_rebase(&b, None).unwrap();
    (dirs, a, b)
}

fn sync(dir: &Path) -> Result<SyncReport, CommandError> {
    sync_vault(dir, Some(&ident()), &credentials::MemoryStore::default())
}

fn remote_text(bare: &Path, path: &str) -> Option<String> {
    let repo = Repository::open(bare).unwrap();
    let tree = repo
        .find_reference("refs/heads/main")
        .unwrap()
        .peel_to_tree()
        .unwrap();
    let entry = tree.get_path(Path::new(path)).ok()?;
    let blob = repo.find_blob(entry.id()).unwrap();
    Some(String::from_utf8(blob.content().to_vec()).unwrap())
}

fn change_lfs_files(dir: &Path) {
    fs::write(dir.join("old.png"), RAW).unwrap();
    fs::write(dir.join("new.png"), RAW).unwrap();
}

fn assert_kept(dir: &Path) {
    assert_eq!(fs::read_to_string(dir.join("old.png")).unwrap(), RAW);
    assert_eq!(fs::read_to_string(dir.join("new.png")).unwrap(), RAW);
}

#[test]
fn a_sync_keeps_the_lfs_files_local_and_names_them() {
    // A fast-forward, and a rebase of a commit of its own.
    for own_commit in [false, true] {
        let (dirs, a, b) = lfs_pair(if own_commit { "lfs-rebase" } else { "lfs-ff" });
        change_lfs_files(&b);
        if own_commit {
            fs::write(b.join("mine.md"), "mine").unwrap();
        }
        push_remote_commit(&a);

        let report = sync(&b).unwrap();

        assert_eq!(report.left_out, vec!["new.png", "old.png"]);
        assert_eq!(report.committed, own_commit);
        assert!(report.pulled, "{report:?}");
        assert_kept(&b);
        assert!(b.join("remote.md").exists());
        assert_eq!(remote_text(&dirs[0], "old.png").as_deref(), Some("old"));
        assert_eq!(remote_text(&dirs[0], "new.png"), None);
        assert_eq!(
            remote_text(&dirs[0], "mine.md").is_some(),
            own_commit,
            "the note is pushed"
        );
    }
}

#[test]
fn a_sync_that_would_overwrite_a_changed_lfs_file_fails_and_keeps_it() {
    for (name, file, own_commit) in [
        ("lfs-blocked-changed", "old.png", false),
        ("lfs-blocked-new", "new.png", false),
        ("lfs-blocked-rebase", "old.png", true),
    ] {
        let (_dirs, a, b) = lfs_pair(name);
        change_lfs_files(&b);
        if own_commit {
            fs::write(b.join("mine.md"), "mine").unwrap();
        }
        fs::write(a.join(file), "theirs").unwrap();
        commit_all(&a, "theirs").unwrap();
        push(&a, None).unwrap();

        let err = sync(&b).unwrap_err();

        assert_eq!(err.code, ErrorCode::LfsBlocked, "{name}: {err}");
        assert_eq!(err.params["files"], file);
        assert_kept(&b);
        let repo = Repository::open(&b).unwrap();
        assert!(!repo.head_detached().unwrap());
    }
}

#[test]
fn the_repair_of_an_interrupted_sync_keeps_the_changed_lfs_files() {
    let (dirs, a, b) = lfs_pair("lfs-repair");
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add y").unwrap();
    push_remote_commit(&a);
    interrupted_sync::interrupt_rebase(&b, 0);
    change_lfs_files(&b);

    let report = sync(&b).unwrap();

    assert_eq!(report.repaired, vec![repair::Repair::InterruptedRebase]);
    assert_eq!(report.left_out, vec!["new.png", "old.png"]);
    assert_kept(&b);
    assert_eq!(remote_text(&dirs[0], "old.png").as_deref(), Some("old"));
    assert_eq!(remote_text(&dirs[0], "new.png"), None);
    assert_eq!(remote_text(&dirs[0], "y.md").as_deref(), Some("y"));
    assert!(!b.join(".git/nixe-lfs-aside").exists());
}

#[test]
fn a_sync_puts_back_what_a_cut_off_repair_left_aside() {
    let (_dirs, _a, b) = lfs_pair("lfs-aside");
    let aside = b.join(".git/nixe-lfs-aside/pictures");
    fs::create_dir_all(&aside).unwrap();
    fs::write(aside.join("new.png"), RAW).unwrap();

    sync(&b).unwrap();

    assert_eq!(fs::read_to_string(b.join("pictures/new.png")).unwrap(), RAW);
    assert!(!b.join(".git/nixe-lfs-aside").exists());
}

#[test]
fn the_repair_does_not_put_back_what_the_rebase_step_wrote() {
    let (dirs, a, b) = lfs_pair("lfs-step");
    // Two local commits with the raw content, as Nixe made them before (#1854).
    for text in ["v1", "v2"] {
        fs::write(b.join("old.png"), text).unwrap();
        commit_all(&b, text).unwrap();
    }
    push_remote_commit(&a);
    interrupted_sync::interrupt_rebase(&b, 0);

    sync(&b).unwrap();

    assert_eq!(fs::read_to_string(b.join("old.png")).unwrap(), "v2");
    assert_eq!(remote_text(&dirs[0], "old.png").as_deref(), Some("v2"));
    assert!(clean(&b));
}

/// The LFS pointer of `content`.
fn pointer_of(content: &str) -> String {
    let hash: String = Sha256::digest(content)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!(
        "version https://git-lfs.github.com/spec/v1\noid sha256:{hash}\nsize {}\n",
        content.len()
    )
}

#[test]
fn a_sync_pulls_over_an_lfs_file_that_has_its_content_and_no_change() {
    for own_commit in [false, true] {
        let (_dirs, a, b) = lfs_pair(if own_commit {
            "lfs-same-rebase"
        } else {
            "lfs-same-ff"
        });
        fs::write(a.join("p.png"), pointer_of("one")).unwrap();
        commit_all(&a, "one").unwrap();
        push(&a, None).unwrap();
        pull_rebase(&b, None).unwrap();
        // The content, while the index has the stat data of the pointer text.
        fs::write(b.join("p.png"), "one").unwrap();
        if own_commit {
            fs::write(b.join("mine.md"), "mine").unwrap();
        }
        fs::write(a.join("p.png"), pointer_of("two")).unwrap();
        commit_all(&a, "two").unwrap();
        push(&a, None).unwrap();

        let report = sync(&b).unwrap();

        assert!(report.pulled, "{report:?}");
        assert_eq!(report.committed, own_commit);
        assert_eq!(
            fs::read_to_string(b.join("p.png")).unwrap(),
            pointer_of("two")
        );
        assert!(clean(&b));
    }
}
