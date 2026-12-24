use super::*;
use crate::credentials::MemoryStore;
use crate::test_dir::TestDir;

mod atomic;
mod crlf;
mod remote;
mod unfinished_merge;
mod vault_lock;

fn temp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-review-{name}-"))
}

fn init(name: &str) -> (TestDir, Repository) {
    let dir = temp(name);
    let repo = Repository::init(&dir).unwrap();
    let mut cfg = repo.config().unwrap();
    cfg.set_str("user.name", "Tester").unwrap();
    cfg.set_str("user.email", "t@example.com").unwrap();
    // Not what the machine has configured: Git for Windows sets `true`.
    cfg.set_str("core.autocrlf", "false").unwrap();
    (dir, repo)
}

/// Commits the given files (`None` deletes) on the current HEAD.
fn commit(dir: &Path, repo: &Repository, files: &[(&str, Option<&str>)], msg: &str) {
    let mut index = repo.index().unwrap();
    for (file, text) in files {
        match text {
            Some(t) => {
                fs::write(dir.join(file), t).unwrap();
                index.add_path(Path::new(file)).unwrap();
            }
            None => {
                fs::remove_file(dir.join(file)).unwrap();
                index.remove_path(Path::new(file)).unwrap();
            }
        }
    }
    index.write().unwrap();
    let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
    let sig = repo.signature().unwrap();
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    repo.commit(Some("HEAD"), &sig, &sig, msg, &tree, &parents)
        .unwrap();
}

/// Cuts `branch` from HEAD, commits there, and returns to the working branch.
fn on_branch(dir: &Path, repo: &Repository, branch: &str, files: &[(&str, Option<&str>)]) {
    let work = repo.head().unwrap().name().unwrap().to_owned();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    repo.branch(branch, &head, true).unwrap();
    repo.set_head(&format!("refs/heads/{branch}")).unwrap();
    commit(dir, repo, files, "agent");
    repo.set_head(&work).unwrap();
    repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force()))
        .unwrap();
}

fn tip(repo: &Repository, branch: &str) -> String {
    repo.find_branch(branch, BranchType::Local)
        .unwrap()
        .get()
        .target()
        .unwrap()
        .to_string()
}

const BASE: &str = "one\ntwo\nthree\nfour\nfive\nsix\nseven\n";
const THEIRS: &str = "ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n";

fn accept(index: usize) -> HunkDecision {
    HunkDecision {
        index,
        accept: true,
        text: None,
    }
}

fn note(path: &str, hunks: Vec<HunkDecision>) -> NoteDecision {
    NoteDecision {
        path: path.into(),
        accepted: false,
        hunks,
        resolve: None,
    }
}

fn finish(
    dir: &Path,
    repo: &Repository,
    d: &[NoteDecision],
    delete: bool,
) -> Result<ReviewOutcome, String> {
    review_finish(
        dir,
        "claude/x",
        &tip(repo, "claude/x"),
        d,
        delete,
        None,
        &MemoryStore::default(),
    )
}

/// A script branch (ADR 0011): the input commit adds `in.md`, the run changes it. The vault
/// is back on the working branch and holds `vault` as `in.md`, uncommitted.
fn script_branch(name: &str, vault: Option<&str>) -> (TestDir, Repository) {
    let (dir, repo) = init(name);
    commit(&dir, &repo, &[("a.md", Some("a\n"))], "init");
    let work = repo.head().unwrap().name().unwrap().to_owned();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    repo.branch("claude/x", &head, true).unwrap();
    repo.set_head("refs/heads/claude/x").unwrap();
    drop(head);
    commit(
        &dir,
        &repo,
        &[("in.md", Some(BASE))],
        "input\n\nNixe-Script-Input: in.md\n",
    );
    commit(&dir, &repo, &[("in.md", Some(THEIRS))], "run");
    repo.set_head(&work).unwrap();
    let mut index = repo.index().unwrap();
    index
        .read_tree(&repo.head().unwrap().peel_to_tree().unwrap())
        .unwrap();
    index.write().unwrap();
    drop(index);
    match vault {
        Some(text) => fs::write(dir.join("in.md"), text).unwrap(),
        None => fs::remove_file(dir.join("in.md")).unwrap(),
    }
    (dir, repo)
}

fn committed(repo: &Repository, path: &str) -> Option<String> {
    blob_text(repo, repo.head().unwrap().target().unwrap(), path)
}

#[test]
fn hunks_of_a_script_branch_compare_against_the_input_commit() {
    let (dir, repo) = script_branch("script-hunks", Some(BASE));
    let h = review_hunks(&dir, &tip(&repo, "claude/x"), "in.md").unwrap();
    assert_eq!(h.len(), 2);
    assert_eq!((h[0].old.as_str(), h[0].new.as_str()), ("one\n", "ONE\n"));
}

#[test]
fn an_unchanged_arrived_file_takes_the_changes_of_the_run() {
    let (dir, repo) = script_branch("script-clean", Some(BASE));
    let d = note("in.md", vec![accept(0), accept(1)]);
    let out = finish(&dir, &repo, &[d], false).unwrap();
    assert!(out.conflicts.is_empty());
    assert_eq!(out.applied, vec!["in.md"]);
    assert_eq!(fs::read_to_string(dir.join("in.md")).unwrap(), THEIRS);
    assert_eq!(committed(&repo, "in.md").as_deref(), Some(THEIRS));
}

#[test]
fn an_edited_arrived_file_merges_against_the_input_content() {
    let mine = BASE.replace("four", "FOUR");
    let (dir, repo) = script_branch("script-merge", Some(&mine));
    let out = finish(&dir, &repo, &[note("in.md", vec![accept(0)])], false).unwrap();
    assert!(out.conflicts.is_empty());
    assert_eq!(
        fs::read_to_string(dir.join("in.md")).unwrap(),
        "ONE\ntwo\nthree\nFOUR\nfive\nsix\nseven\n"
    );
}

#[test]
fn a_deleted_arrived_file_is_written_as_a_new_note() {
    let (dir, repo) = script_branch("script-gone", None);
    let out = finish(&dir, &repo, &[note("in.md", vec![accept(1)])], false).unwrap();
    assert!(out.conflicts.is_empty());
    assert_eq!(out.applied, vec!["in.md"]);
    let want = BASE.replace("seven", "SEVEN");
    assert_eq!(fs::read_to_string(dir.join("in.md")).unwrap(), want);
    assert_eq!(committed(&repo, "in.md"), Some(want));
}

#[test]
fn an_arrived_file_that_is_not_utf8_conflicts_and_keeps_its_bytes() {
    let (dir, repo) = script_branch("script-binary", Some(BASE));
    let bytes = b"caf\xe9\n";
    fs::write(dir.join("in.md"), bytes).unwrap();
    let before = repo.head().unwrap().target();
    let out = finish(&dir, &repo, &[note("in.md", vec![accept(0)])], false).unwrap();
    assert_eq!(out.conflicts.len(), 1);
    assert_eq!(out.conflicts[0].mine.as_deref(), Some("caf\u{fffd}\n"));
    assert!(out.applied.is_empty() && out.commit.is_none());
    assert_eq!(fs::read(dir.join("in.md")).unwrap(), bytes);
    assert_eq!(repo.head().unwrap().target(), before);
}

#[test]
fn a_rejected_arrived_file_that_was_deleted_stays_deleted() {
    let (dir, repo) = script_branch("script-reject", None);
    let out = finish(&dir, &repo, &[note("in.md", vec![])], false).unwrap();
    assert!(out.applied.is_empty() && out.commit.is_none());
    assert!(!dir.join("in.md").exists());
}

#[test]
fn hunks_list_the_changed_blocks_of_a_note() {
    let (dir, repo) = init("hunks");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    let h = review_hunks(&dir, &tip(&repo, "claude/x"), "a.md").unwrap();
    assert_eq!(h.len(), 2);
    assert_eq!((h[0].old.as_str(), h[0].new.as_str()), ("one\n", "ONE\n"));
    assert_eq!((h[0].old_start, h[0].old_lines), (0, 1));
    assert_eq!(
        (h[1].old.as_str(), h[1].new.as_str()),
        ("seven\n", "SEVEN\n")
    );
    assert_eq!(h[1].old_start, 6);
}

#[test]
fn partial_acceptance_commits_only_the_accepted_hunks() {
    let (dir, repo) = init("partial");
    commit(
        &dir,
        &repo,
        &[("a.md", Some(BASE)), ("b.md", Some("b"))],
        "init",
    );
    on_branch(
        &dir,
        &repo,
        "claude/x",
        &[
            ("a.md", Some(THEIRS)),
            ("b.md", Some("b2")),
            ("c.md", Some("new")),
        ],
    );
    let before = repo.head().unwrap().target().unwrap();
    let out = finish(
        &dir,
        &repo,
        &[
            note("a.md", vec![accept(1)]),
            note("b.md", vec![]),
            NoteDecision {
                accepted: true,
                ..note("c.md", vec![accept(0)])
            },
        ],
        false,
    )
    .unwrap();
    assert!(out.conflicts.is_empty());
    assert_eq!(out.applied, vec!["a.md", "c.md"]);
    assert_eq!(
        fs::read_to_string(dir.join("a.md")).unwrap(),
        "one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n"
    );
    assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "b");
    assert_eq!(fs::read_to_string(dir.join("c.md")).unwrap(), "new");
    let commit = repo
        .find_commit(git2::Oid::from_str(&out.commit.unwrap()).unwrap())
        .unwrap();
    assert!(commit
        .message()
        .unwrap()
        .starts_with("review: accept changes from claude/x"));
    assert_eq!(commit.parent_id(0).unwrap(), before);
    assert_eq!(repo.head().unwrap().target().unwrap(), commit.id());
    // Branch kept when not asked to delete it.
    assert!(repo.find_branch("claude/x", BranchType::Local).is_ok());
}

#[test]
fn an_accepted_hunk_can_be_edited_first() {
    let (dir, repo) = init("edit");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    let edited = HunkDecision {
        index: 0,
        accept: true,
        text: Some("Uno".into()),
    };
    finish(&dir, &repo, &[note("a.md", vec![edited])], false).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("a.md")).unwrap(),
        "Uno\ntwo\nthree\nfour\nfive\nsix\nseven\n"
    );
}

#[test]
fn a_deleted_note_is_removed_when_accepted_and_kept_when_rejected() {
    let (dir, repo) = init("delete");
    commit(
        &dir,
        &repo,
        &[("a.md", Some("a\n")), ("b.md", Some("b\n"))],
        "init",
    );
    on_branch(&dir, &repo, "claude/x", &[("a.md", None), ("b.md", None)]);
    let out = finish(&dir, &repo, &[note("a.md", vec![accept(0)])], false).unwrap();
    assert_eq!(out.applied, vec!["a.md"]);
    assert!(!dir.join("a.md").exists());
    assert!(dir.join("b.md").exists());
    assert!(repo
        .head()
        .unwrap()
        .peel_to_tree()
        .unwrap()
        .get_name("a.md")
        .is_none());
}

#[test]
fn changes_made_in_the_vault_meanwhile_are_merged() {
    let (dir, repo) = init("merge");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    // The user edited the middle of the note on the working branch.
    commit(
        &dir,
        &repo,
        &[("a.md", Some("one\ntwo\nthree\nFOUR\nfive\nsix\nseven\n"))],
        "mine",
    );
    let out = finish(
        &dir,
        &repo,
        &[note("a.md", vec![accept(0), accept(1)])],
        false,
    )
    .unwrap();
    assert!(out.conflicts.is_empty(), "{out:?}");
    assert_eq!(
        fs::read_to_string(dir.join("a.md")).unwrap(),
        "ONE\ntwo\nthree\nFOUR\nfive\nsix\nSEVEN\n"
    );
}

#[test]
fn a_note_that_no_longer_applies_cleanly_reports_both_versions_and_writes_nothing() {
    let (dir, repo) = init("conflict");
    commit(
        &dir,
        &repo,
        &[("a.md", Some(BASE)), ("b.md", Some("b\n"))],
        "init",
    );
    on_branch(
        &dir,
        &repo,
        "claude/x",
        &[("a.md", Some(THEIRS)), ("b.md", Some("b agent\n"))],
    );
    commit(
        &dir,
        &repo,
        &[("a.md", Some(&BASE.replace("one", "uno")))],
        "mine",
    );
    let head = repo.head().unwrap().target().unwrap();
    let decisions = vec![
        note("a.md", vec![accept(0), accept(1)]),
        note("b.md", vec![accept(0)]),
    ];
    let out = finish(&dir, &repo, &decisions, true).unwrap();
    assert_eq!(out.conflicts.len(), 1);
    let c = &out.conflicts[0];
    assert_eq!(c.path, "a.md");
    assert_eq!(c.mine.as_deref(), Some(BASE.replace("one", "uno").as_str()));
    assert_eq!(c.branch.as_deref(), Some(THEIRS));
    // Nothing was written, committed or deleted, not even the clean note.
    assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "b\n");
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert!(repo.find_branch("claude/x", BranchType::Local).is_ok());

    // Keep mine for the conflict: the rest goes through.
    let mut decisions = decisions;
    decisions[0].resolve = Some(Resolve::Mine);
    let out = finish(&dir, &repo, &decisions, true).unwrap();
    assert!(out.conflicts.is_empty());
    assert_eq!(out.applied, vec!["b.md"]);
    assert_eq!(
        fs::read_to_string(dir.join("a.md")).unwrap(),
        BASE.replace("one", "uno")
    );
}

#[test]
fn the_branch_version_can_replace_a_conflicting_note() {
    let (dir, repo) = init("take-branch");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    commit(
        &dir,
        &repo,
        &[("a.md", Some(&BASE.replace("one", "uno")))],
        "mine",
    );
    let mut d = note("a.md", vec![accept(0), accept(1)]);
    d.resolve = Some(Resolve::Branch);
    finish(&dir, &repo, &[d], false).unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), THEIRS);
}

#[test]
fn a_note_deleted_in_the_vault_but_changed_by_the_branch_conflicts() {
    let (dir, repo) = init("deleted-mine");
    commit(
        &dir,
        &repo,
        &[("a.md", Some(BASE)), ("z.md", Some("z"))],
        "init",
    );
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    commit(&dir, &repo, &[("a.md", None)], "mine");
    let out = finish(&dir, &repo, &[note("a.md", vec![accept(0)])], false).unwrap();
    assert_eq!(out.conflicts.len(), 1);
    assert_eq!(out.conflicts[0].mine, None);
    assert!(!dir.join("a.md").exists());
}

#[test]
fn rejecting_everything_changes_nothing_and_deletes_the_branch() {
    let (dir, repo) = init("reject");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    let head = repo.head().unwrap().target().unwrap();
    let out = finish(&dir, &repo, &[note("a.md", vec![])], true).unwrap();
    assert_eq!(out.commit, None);
    assert!(out.applied.is_empty());
    assert!(out.branch_deleted);
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), BASE);
    assert!(repo.find_branch("claude/x", BranchType::Local).is_err());
}

#[test]
fn unfinished_decisions_are_saved_in_the_git_directory_and_survive_a_reopen() {
    let (dir, repo) = init("state");
    commit(&dir, &repo, &[("a.md", Some("a"))], "init");
    assert_eq!(review_state_load(&dir, "claude/x").unwrap(), None);
    review_state_save(&dir, "claude/x", Some("{\"tip\":\"t\"}")).unwrap();
    assert_eq!(
        review_state_load(&dir, "claude/x").unwrap().as_deref(),
        Some("{\"tip\":\"t\"}")
    );
    assert_eq!(review_state_load(&dir, "claude/y").unwrap(), None);
    // It is not part of the vault.
    assert!(!dir.join("nixe-review").exists());
    review_state_save(&dir, "claude/x", None).unwrap();
    assert_eq!(review_state_load(&dir, "claude/x").unwrap(), None);
}

#[test]
fn finishing_clears_the_saved_state() {
    let (dir, repo) = init("state-clear");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    review_state_save(&dir, "claude/x", Some("{}")).unwrap();
    finish(&dir, &repo, &[note("a.md", vec![])], false).unwrap();
    assert_eq!(review_state_load(&dir, "claude/x").unwrap(), None);
}

#[test]
fn a_vault_with_crlf_by_autocrlf_takes_the_changes_and_keeps_crlf() {
    let (dir, repo) = init("autocrlf");
    repo.config()
        .unwrap()
        .set_str("core.autocrlf", "true")
        .unwrap();
    commit(&dir, &repo, &[("a.md", Some(BASE))], "base");
    on_branch(&dir, &repo, "nixe/x", &[("a.md", Some(THEIRS))]);
    fs::write(dir.join("a.md"), BASE.replace('\n', "\r\n")).unwrap();

    let out = review_finish(
        &dir,
        "nixe/x",
        &tip(&repo, "nixe/x"),
        &[note("a.md", vec![accept(0), accept(1)])],
        false,
        None,
        &MemoryStore::default(),
    )
    .unwrap();

    assert!(out.conflicts.is_empty(), "{:?}", out.conflicts);
    assert_eq!(
        fs::read_to_string(dir.join("a.md")).unwrap(),
        THEIRS.replace('\n', "\r\n")
    );
}

#[test]
fn an_accepted_note_of_git_lfs_is_written_but_not_committed() {
    let (dir, repo) = init("lfs");
    fs::write(dir.join(".gitattributes"), "a.md filter=lfs\n").unwrap();
    commit(
        &dir,
        &repo,
        &[("a.md", Some(BASE)), ("b.md", Some(BASE))],
        "base",
    );
    on_branch(
        &dir,
        &repo,
        "claude/x",
        &[("a.md", Some(THEIRS)), ("b.md", Some(THEIRS))],
    );

    let both = |path| note(path, vec![accept(0), accept(1)]);
    finish(&dir, &repo, &[both("a.md"), both("b.md")], false).unwrap();

    let tree = repo.head().unwrap().peel_to_tree().unwrap();
    let text = |path: &str| {
        let entry = tree.get_path(Path::new(path)).unwrap();
        repo.find_blob(entry.id()).unwrap().content().to_vec()
    };
    assert_eq!(text("a.md"), BASE.as_bytes());
    assert_eq!(text("b.md"), THEIRS.as_bytes());
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), THEIRS);
}
