use super::*;
use crate::mcp_write::{append_to, set_in, Target};
use crate::test_dir::TestDir;
use serde_json::Value;
use std::fs;

/// A vault with one commit of `Note.md` and `Templates/T.md`, the working branch `main`.
fn vault(name: &str) -> (TestDir, Repository) {
    let dir = TestDir::new(&format!("nixe-mcp-branch-{name}-"));
    let repo = Repository::init(&*dir).unwrap();
    repo.set_head("refs/heads/main").unwrap();
    let mut cfg = repo.config().unwrap();
    cfg.set_str("user.name", "Config Author").unwrap();
    cfg.set_str("user.email", "config@example.com").unwrap();
    fs::create_dir_all(dir.join("Templates")).unwrap();
    fs::write(dir.join("Note.md"), "note\n").unwrap();
    fs::write(dir.join("Templates/T.md"), "# {{title}}\n").unwrap();
    commit_all(&repo, "init");
    (dir, repo)
}

fn commit_all(repo: &Repository, msg: &str) {
    let mut index = repo.index().unwrap();
    index
        .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
        .unwrap();
    index.write().unwrap();
    let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
    let sig = repo.signature().unwrap();
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    repo.commit(Some("HEAD"), &sig, &sig, msg, &tree, &parents)
        .unwrap();
}

fn tip(repo: &Repository, branch: &str) -> Oid {
    repo.refname_to_id(&ref_name(branch)).unwrap()
}

fn on_branch(repo: &Repository, branch: &str, rel: &str) -> Option<String> {
    let tree = repo.find_commit(tip(repo, branch)).unwrap().tree().unwrap();
    let entry = tree.get_path(Path::new(rel)).ok()?;
    let blob = repo.find_blob(entry.id()).unwrap();
    Some(String::from_utf8(blob.content().to_vec()).unwrap())
}

fn target(tool: &'static str) -> Target {
    Target::Branch(BranchTarget::new("claude/notes", tool))
}

fn status(repo: &Repository) -> usize {
    repo.statuses(None).unwrap().len()
}

#[test]
fn a_bare_name_gets_the_default_prefix() {
    assert_eq!(branch_name("notes"), "claude/notes");
    assert_eq!(branch_name("ai/notes"), "ai/notes");
}

#[test]
fn the_branch_is_checked_at_start() {
    let (dir, _repo) = vault("check");
    assert_eq!(checked_branch(&dir, "notes").unwrap(), "claude/notes");
    for bad in ["a..b", "a b", "notes.lock", "x~"] {
        assert!(
            matches!(checked_branch(&dir, bad), Err(CliError::Usage(_))),
            "{bad}"
        );
    }
    assert_eq!(checked_branch(&dir, "ai/main").unwrap(), "ai/main");
    // `main` is checked out, but `notes` → `claude/notes`; the full name `main` has no slash.
    assert_eq!(checked_branch(&dir, "main").unwrap(), "claude/main");
    // The checked-out branch.
    let repo = Repository::open(&*dir).unwrap();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    repo.branch("claude/work", &head, false).unwrap();
    repo.set_head("refs/heads/claude/work").unwrap();
    match checked_branch(&dir, "work") {
        Err(CliError::Usage(m)) => assert!(m.contains("checked-out"), "{m}"),
        other => panic!("{:?}", other.map_err(|_| ())),
    }

    let plain = TestDir::new("nixe-mcp-branch-plain-");
    assert!(matches!(
        checked_branch(&plain, "notes"),
        Err(CliError::Failed(m)) if m.contains("not a Git repository")
    ));
    let empty = TestDir::new("nixe-mcp-branch-empty-");
    Repository::init(&*empty).unwrap();
    assert!(matches!(
        checked_branch(&empty, "notes"),
        Err(CliError::Failed(m)) if m.contains("no commit")
    ));
}

#[test]
fn each_write_is_one_commit_on_the_branch_and_the_vault_stays_as_it_was() {
    let (dir, repo) = vault("writes");
    let head = repo.head().unwrap().target().unwrap();
    let before = fs::read_to_string(dir.join("Note.md")).unwrap();

    target("create_note")
        .create(&dir, "Ideas/New.md", "new\n")
        .unwrap();
    let first = tip(&repo, "claude/notes");
    assert_eq!(repo.find_commit(first).unwrap().parent_id(0).unwrap(), head);
    append_to(&target("append_note"), &dir, "Note.md", "more").unwrap();
    let second = tip(&repo, "claude/notes");
    set_in(
        &target("set_property"),
        &dir,
        "Ideas/New.md",
        "status",
        &Value::from("done"),
    )
    .unwrap();
    let third = tip(&repo, "claude/notes");

    let c3 = repo.find_commit(third).unwrap();
    assert_eq!(c3.parent_id(0).unwrap(), second);
    assert_eq!(
        repo.find_commit(second).unwrap().parent_id(0).unwrap(),
        first
    );
    assert_eq!(
        c3.summary().unwrap().unwrap(),
        "mcp: set_property Ideas/New.md"
    );
    assert_eq!(c3.author().name().unwrap(), "Config Author");
    assert_eq!(
        repo.find_commit(second)
            .unwrap()
            .summary()
            .unwrap()
            .unwrap(),
        "mcp: append_note Note.md"
    );
    assert_eq!(
        on_branch(&repo, "claude/notes", "Note.md").unwrap(),
        "note\nmore\n"
    );
    assert_eq!(
        on_branch(&repo, "claude/notes", "Ideas/New.md").unwrap(),
        "---\nstatus: done\n---\nnew\n"
    );
    assert_eq!(
        on_branch(&repo, "claude/notes", "Templates/T.md").unwrap(),
        "# {{title}}\n"
    );

    // Working tree, index, HEAD and the working branch are untouched.
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert_eq!(repo.head().unwrap().name().unwrap(), "refs/heads/main");
    assert_eq!(status(&repo), 0);
    assert_eq!(fs::read_to_string(dir.join("Note.md")).unwrap(), before);
    assert!(!dir.join("Ideas").exists());

    let listed = git::review_branches(&dir, "claude/").unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].name, "claude/notes");
    assert_eq!(listed[0].ahead, 3);
    assert_eq!(listed[0].notes, 2);
}

#[test]
fn a_branch_moved_between_read_and_commit_is_left_as_the_other_writer_left_it() {
    let (dir, repo) = vault("moved");
    target("create_note").create(&dir, "A.md", "a\n").unwrap();
    let t = target("append_note");
    let read = t.read(&dir, "A.md").unwrap().unwrap();
    // Another writer commits an unrelated note onto the branch.
    target("create_note").create(&dir, "B.md", "b\n").unwrap();
    let theirs = tip(&repo, "claude/notes");
    let err = t.replace(&dir, "A.md", &read, "a\nmine\n").unwrap_err();
    assert!(err.contains("the branch moved; retry"), "{err}");
    assert_eq!(tip(&repo, "claude/notes"), theirs);
    assert_eq!(on_branch(&repo, "claude/notes", "A.md").unwrap(), "a\n");
}

#[test]
fn a_branch_created_by_another_writer_meanwhile_is_not_replaced() {
    let (dir, repo) = vault("raced");
    let t = target("create_note");
    assert_eq!(t.read(&dir, "A.md").unwrap(), None);
    target("create_note").create(&dir, "B.md", "b\n").unwrap();
    let theirs = tip(&repo, "claude/notes");
    let err = t.create(&dir, "A.md", "a\n").unwrap_err();
    assert!(err.contains("the branch moved"), "{err}");
    assert_eq!(tip(&repo, "claude/notes"), theirs);
}

#[test]
fn a_branch_write_during_a_held_lock_gets_the_busy_error_and_writes_nothing() {
    use crate::git::lock::{probe, VAULT_BUSY};
    let (dir, repo) = vault("lock-busy");
    target("create_note").create(&dir, "A.md", "a\n").unwrap();
    let before = tip(&repo, "claude/notes");
    let t = target("append_note");
    let read = t.read(&dir, "A.md").unwrap().unwrap();
    let holder = probe::hold(&dir);

    probe::with_timeout(std::time::Duration::from_millis(50), || {
        let err = target("create_note")
            .create(&dir, "B.md", "b\n")
            .unwrap_err();
        assert!(err.starts_with(VAULT_BUSY), "{err}");
        let err = t.replace(&dir, "A.md", &read, "a\nmore\n").unwrap_err();
        assert!(err.starts_with(VAULT_BUSY), "{err}");
    });

    assert_eq!(tip(&repo, "claude/notes"), before);
    assert_eq!(on_branch(&repo, "claude/notes", "B.md"), None);
    drop(holder);
    // Once the lock is free the same call goes through.
    t.replace(&dir, "A.md", &read, "a\nmore\n").unwrap();
    assert_eq!(
        on_branch(&repo, "claude/notes", "A.md").unwrap(),
        "a\nmore\n"
    );
}

#[test]
fn a_branch_write_during_a_held_lock_waits_and_then_runs() {
    use crate::git::lock::probe;
    let (dir, repo) = vault("lock-wait");
    let holder = probe::hold(&dir);
    let root = dir.to_path_buf();
    let writing = std::thread::spawn(move || {
        BranchTarget::new("claude/notes", "create_note").create(&root, "A.md", "a\n")
    });
    std::thread::sleep(std::time::Duration::from_millis(100));
    assert!(!writing.is_finished(), "it wrote while the lock was held");
    assert!(repo.find_reference("refs/heads/claude/notes").is_err());
    drop(holder);

    assert_eq!(writing.join().unwrap().unwrap(), "A.md");
    assert_eq!(on_branch(&repo, "claude/notes", "A.md").unwrap(), "a\n");
}

#[test]
fn create_refuses_a_name_that_exists_on_the_branch_tip() {
    let (dir, repo) = vault("exists");
    target("create_note")
        .create(&dir, "Only/On/Branch.md", "x\n")
        .unwrap();
    let before = tip(&repo, "claude/notes");
    let err = target("create_note")
        .create(&dir, "Only/On/Branch.md", "y\n")
        .unwrap_err();
    assert!(err.contains("exists"), "{err}");
    assert!(target("create_note")
        .create(&dir, "Note.md", "y\n")
        .unwrap_err()
        .contains("exists"));
    // A file where a folder of the path should be.
    assert!(target("create_note")
        .create(&dir, "Note.md/Sub.md", "y\n")
        .is_err());
    assert_eq!(tip(&repo, "claude/notes"), before);
    assert!(!dir.join("Only").exists());
}

#[test]
fn the_guard_applies_as_tree_paths() {
    let (dir, repo) = vault("guard");
    for rel in ["../A.md", "/A.md", ".git/A.md", "a/.hidden/A.md", "A.txt"] {
        assert!(
            target("create_note").create(&dir, rel, "x").is_err(),
            "{rel}"
        );
    }
    let big = "x".repeat(crate::write::MAX_BYTES + 1);
    assert!(target("create_note").create(&dir, "Big.md", &big).is_err());
    assert!(repo.find_reference("refs/heads/claude/notes").is_err());
}

#[test]
fn reads_notes_and_templates_from_the_branch_tip() {
    let (dir, _repo) = vault("reads");
    target("create_note")
        .create(&dir, "Deep/Only.md", "only\n")
        .unwrap();
    let t = BranchTarget::new("claude/notes", "append_note");
    let mut notes = t.notes(&dir).unwrap();
    notes.sort();
    assert_eq!(notes, ["Deep/Only.md", "Note.md", "Templates/T.md"]);
    assert_eq!(
        t.read_file(&dir, "Templates/T.md").unwrap().unwrap(),
        "# {{title}}\n"
    );
    assert_eq!(t.read_file(&dir, "Templates/None.md").unwrap(), None);
    assert!(t.read_file(&dir, "../x.md").is_err());
}

#[test]
fn a_call_that_changes_nothing_adds_no_commit() {
    let (dir, repo) = vault("same");
    set_in(
        &target("set_property"),
        &dir,
        "Note.md",
        "k",
        &Value::from("v"),
    )
    .unwrap();
    let before = tip(&repo, "claude/notes");
    set_in(
        &target("set_property"),
        &dir,
        "Note.md",
        "k",
        &Value::from("v"),
    )
    .unwrap();
    assert_eq!(tip(&repo, "claude/notes"), before);
}

#[test]
fn with_several_roots_only_the_first_one_writes_to_the_branch() {
    let (first, _repo) = vault("roots-a");
    let (second, _repo2) = vault("roots-b");
    let data = TestDir::new("nixe-mcp-branch-roots-data-");
    let roots = crate::workspace::name_roots(&[first.to_path_buf(), second.to_path_buf()]);
    let mut server = crate::mcp::open_roots(&roots, &data).unwrap();
    server.review_branch = Some("claude/notes".into());
    let a = server.roots[0].clone();
    let b = server.roots[1].clone();
    assert!(matches!(
        server.target(&a, "create_note"),
        Ok(Target::Branch(_))
    ));
    let err = server.target(&b, "create_note").err().unwrap();
    assert!(err.contains("first root only"), "{err}");
    server.review_branch = None;
    assert!(matches!(
        server.target(&b, "create_note"),
        Ok(Target::WorkingTree)
    ));
}

#[test]
fn a_note_of_git_lfs_is_not_written_to_the_branch() {
    let (dir, repo) = vault("lfs");
    fs::write(dir.join(".gitattributes"), "*.md filter=lfs\n").unwrap();

    let err = target("create_note")
        .create(&dir, "A.md", "a\n")
        .unwrap_err();

    assert!(err.contains("Git LFS"), "{err}");
    assert!(repo.find_reference("refs/heads/claude/notes").is_err());
}
