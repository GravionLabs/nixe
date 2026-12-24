use super::*;
use crate::git::test_support::{nested_repo, repo_with_commit, temp};
use crate::git::*;
use crate::test_dir::TestDir;
use std::fs;

#[test]
fn a_folder_without_repository_has_no_git() {
    let dir = temp("none");
    assert!(Git2Backend::open(&dir).is_none());
    assert_eq!(vault_status(&dir).unwrap(), None);
    assert!(vault_commit(&dir, None, None).is_err());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_repository_further_up_does_not_count() {
    let dir = temp("nested");
    Repository::init(&dir).unwrap();
    let sub = dir.join("vault");
    fs::create_dir_all(&sub).unwrap();
    assert!(Git2Backend::open(&sub).is_none());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn lists_added_modified_and_deleted_notes() {
    let (dir, backend) = repo_with_commit("status");
    fs::write(dir.join("b.md"), "new").unwrap();
    fs::write(dir.join("a.md"), "changed").unwrap();
    let status = backend.status().unwrap();
    assert_eq!(
        status.changes,
        vec![
            GitChange {
                path: "a.md".into(),
                kind: ChangeKind::Modified,
                untracked: false,
                lfs: false,
                pair: None
            },
            GitChange {
                path: "b.md".into(),
                kind: ChangeKind::Added,
                untracked: true,
                lfs: false,
                pair: None
            },
        ]
    );
    fs::remove_file(dir.join("a.md")).unwrap();
    let status = backend.status().unwrap();
    assert_eq!(
        status.changes[0],
        GitChange {
            path: "a.md".into(),
            kind: ChangeKind::Deleted,
            untracked: false,
            lfs: false,
            pair: None
        }
    );
    assert!(status.branch.is_some());
    assert_eq!((status.ahead, status.behind), (0, 0));
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_status_leaves_the_index_untouched() {
    let (dir, backend) = repo_with_commit("status-index");
    // The text of the commit with another time: the status reads the file to see that.
    let file = fs::File::options()
        .write(true)
        .open(dir.join("a.md"))
        .unwrap();
    file.set_modified(std::time::SystemTime::UNIX_EPOCH)
        .unwrap();
    let index = fs::read(dir.join(".git/index")).unwrap();
    assert!(backend.status().unwrap().changes.is_empty());
    assert_eq!(fs::read(dir.join(".git/index")).unwrap(), index);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_new_repository_reports_its_unborn_branch() {
    let dir = temp("unborn");
    let backend = Git2Backend {
        repo: Repository::init(&dir).unwrap(),
    };
    fs::write(dir.join("a.md"), "a").unwrap();
    let status = backend.status().unwrap();
    assert!(status.branch.is_some());
    assert_eq!(status.changes.len(), 1);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn gitignore_missing_lists_all_entries_without_a_gitignore() {
    let (dir, _b) = repo_with_commit("gi-none");
    assert_eq!(
        gitignore_missing(&dir).unwrap().unwrap(),
        vec![".nixe/local/", ".*.nixe-tmp", ".trash/"]
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn gitignore_missing_counts_other_patterns_as_covered() {
    let (dir, _b) = repo_with_commit("gi-covered");
    fs::write(dir.join(".gitignore"), ".nixe/*\n*.nixe-tmp\n").unwrap();
    assert_eq!(gitignore_missing(&dir).unwrap().unwrap(), vec![".trash/"]);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn gitignore_missing_is_none_without_a_repository() {
    let dir = temp("gi-norepo");
    assert_eq!(gitignore_missing(&dir).unwrap(), None);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn gitignore_add_appends_only_the_missing_lines() {
    let (dir, _b) = repo_with_commit("gi-add");
    fs::write(dir.join(".gitignore"), "z.log\n.trash/\nbuild").unwrap();
    let added = gitignore_add(&dir).unwrap();
    assert_eq!(added, vec![".nixe/local/", ".*.nixe-tmp"]);
    assert_eq!(
        fs::read_to_string(dir.join(".gitignore")).unwrap(),
        "z.log\n.trash/\nbuild\n\n# Nixe\n.nixe/local/\n.*.nixe-tmp\n"
    );
    assert!(gitignore_missing(&dir).unwrap().unwrap().is_empty());
    assert!(gitignore_add(&dir).unwrap().is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn the_added_entries_keep_the_reading_positions_in_git() {
    let (dir, b) = repo_with_commit("gi-reading");
    gitignore_add(&dir).unwrap();
    for path in [".nixe/epub/a.epub-0.json", ".nixe/pdf/a.pdf-0.json"] {
        assert!(!b.repo.is_path_ignored(path).unwrap(), "{path}");
    }
    assert!(b
        .repo
        .is_path_ignored(".nixe/pdf/.a.pdf-0.json.nixe-tmp")
        .unwrap());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn gitignore_add_creates_the_file() {
    let (dir, _b) = repo_with_commit("gi-create");
    gitignore_add(&dir).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join(".gitignore")).unwrap(),
        "# Nixe\n.nixe/local/\n.*.nixe-tmp\n.trash/\n"
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn gitignore_ensure_appends_once_and_keeps_the_file() {
    let (dir, _b) = repo_with_commit("gitignore-ensure");
    fs::write(dir.join(".gitignore"), "z.log").unwrap();
    assert!(gitignore_ensure(&dir, "Links/.archive/").unwrap());
    assert_eq!(
        fs::read_to_string(dir.join(".gitignore")).unwrap(),
        "z.log\n\n# Nixe\nLinks/.archive/\n"
    );
    assert!(!gitignore_ensure(&dir, "Links/.archive/").unwrap());
    assert_eq!(
        fs::read_to_string(dir.join(".gitignore"))
            .unwrap()
            .matches("Links/.archive/")
            .count(),
        1
    );
}

#[test]
fn gitignore_ensure_matches_names_with_pattern_characters_literally() {
    for folder in ["[old] Links", "#later", "!keep", "a*b?"] {
        // `*` and `?` are no file name characters on Windows.
        if cfg!(windows) && folder.contains(['*', '?']) {
            continue;
        }
        let dir = TestDir::new("nixe-gitignore-literal-");
        git2::Repository::init(&dir).unwrap();
        let archive = format!("{folder}/.archive/");
        assert!(gitignore_ensure(&dir, &archive).unwrap(), "{folder}");
        assert!(!gitignore_ensure(&dir, &archive).unwrap(), "{folder}");
    }
}

#[test]
fn gitignore_ensure_works_without_a_repository() {
    let dir = temp("gitignore-ensure-plain");
    assert!(gitignore_ensure(&dir, "Links/.archive").unwrap());
    assert!(!gitignore_ensure(&dir, "Links/.archive/").unwrap());
    assert_eq!(
        fs::read_to_string(dir.join(".gitignore")).unwrap(),
        "# Nixe\nLinks/.archive/\n"
    );
}

#[test]
fn gitignore_dismiss_hides_the_hint() {
    let (dir, _b) = repo_with_commit("gi-dismiss");
    gitignore_dismiss(&dir).unwrap();
    assert!(dir.join(".nixe/local").is_dir());
    assert!(gitignore_missing(&dir).unwrap().unwrap().is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn status_tells_whether_a_remote_is_set() {
    let (dir, backend) = repo_with_commit("hasremote");
    assert!(!backend.status().unwrap().has_remote);
    backend.repo.remote("origin", "file:///nowhere").unwrap();
    assert!(backend.status().unwrap().has_remote);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn counts_ahead_and_behind_of_the_upstream() {
    let (dir, backend) = repo_with_commit("aheadbehind");
    let origin = temp("aheadbehind-origin");
    Repository::init_bare(&origin).unwrap();
    let repo = &backend.repo;
    let branch = backend.status().unwrap().branch.unwrap();
    repo.remote("origin", origin.to_str().unwrap()).unwrap();
    let mut remote = repo.find_remote("origin").unwrap();
    let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
    remote.push(&[spec], None).unwrap();
    remote.fetch(&[&branch], None, None).unwrap();
    repo.find_branch(&branch, git2::BranchType::Local)
        .unwrap()
        .set_upstream(Some(&format!("origin/{branch}")))
        .unwrap();
    assert_eq!(
        (
            backend.status().unwrap().ahead,
            backend.status().unwrap().behind
        ),
        (0, 0)
    );
    fs::write(dir.join("b.md"), "b").unwrap();
    backend.commit(Some("second"), None).unwrap();
    let status = backend.status().unwrap();
    assert_eq!((status.ahead, status.behind), (1, 0));

    // Publish the second commit, then reset the local branch behind it.
    let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
    repo.find_remote("origin")
        .unwrap()
        .push(&[spec], None)
        .unwrap();
    repo.find_remote("origin")
        .unwrap()
        .fetch(&[&branch], None, None)
        .unwrap();
    assert_eq!(
        {
            let s = backend.status().unwrap();
            (s.ahead, s.behind)
        },
        (0, 0)
    );
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    let first = head.parent(0).unwrap();
    repo.reset(first.as_object(), git2::ResetType::Hard, None)
        .unwrap();
    let status = backend.status().unwrap();
    assert_eq!((status.ahead, status.behind), (0, 1));
    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(origin);
}

#[test]
fn a_renamed_note_is_reported_as_a_pair() {
    let (dir, backend) = repo_with_commit("pairs");
    fs::create_dir(dir.join("sub")).unwrap();
    fs::rename(dir.join("a.md"), dir.join("sub/moved.md")).unwrap();
    fs::write(dir.join("other.md"), "different").unwrap();
    let changes = backend.status().unwrap().changes;
    let pair = |path: &str| {
        changes
            .iter()
            .find(|c| c.path == path)
            .unwrap()
            .pair
            .clone()
    };
    assert_eq!(pair("a.md").as_deref(), Some("sub/moved.md"));
    assert_eq!(pair("sub/moved.md").as_deref(), Some("a.md"));
    assert_eq!(pair("other.md"), None);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn nested_repositories_and_worktrees_are_no_changes() {
    let (dir, backend) = repo_with_commit("status-nested");
    nested_repo(&dir, "clone");
    backend.repo.worktree("x", &dir.join("x"), None).unwrap();
    assert_eq!(backend.status().unwrap().changes, vec![]);
}

#[test]
fn lists_the_conflicted_notes_of_an_unfinished_merge() {
    let (dir, backend) = repo_with_commit("status-conflict");
    let repo = &backend.repo;
    let base = repo.head().unwrap().peel_to_commit().unwrap();
    let main = repo.head().unwrap().name().unwrap().to_owned();
    repo.branch("other", &base, false).unwrap();
    repo.set_head("refs/heads/other").unwrap();
    fs::write(dir.join("a.md"), "theirs").unwrap();
    backend.commit(Some("theirs"), None).unwrap();
    let theirs = repo.head().unwrap().target().unwrap();
    repo.set_head(&main).unwrap();
    repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force()))
        .unwrap();
    fs::write(dir.join("a.md"), "ours").unwrap();
    backend.commit(Some("ours"), None).unwrap();
    let theirs = repo.find_annotated_commit(theirs).unwrap();
    repo.merge(&[&theirs], None, None).unwrap();

    let status = backend.status().unwrap();

    assert_eq!(
        status.changes,
        vec![GitChange {
            path: "a.md".into(),
            kind: ChangeKind::Conflicted,
            untracked: false,
            lfs: false,
            pair: None
        }]
    );
    assert_eq!(
        serde_json::to_value(ChangeKind::Conflicted).unwrap(),
        "conflicted"
    );
}
