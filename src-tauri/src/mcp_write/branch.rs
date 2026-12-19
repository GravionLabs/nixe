//! The review-branch target of the write tools (`nixe mcp --allow-write --review-branch <name>`,
//! #795). Every successful call becomes one commit on the branch, written with `git2` straight to
//! the branch ref from the tip's tree plus the changed blob. Nothing is checked out: the working
//! tree, the index of Git and the checked-out branch are never touched. The ref moves only when
//! it still points to the tip this call read (compare-and-swap), so a writer that moved the
//! branch in between is never overwritten.

use std::cell::Cell;
use std::path::Path;

use git2::{ErrorCode, ObjectType, Oid, Repository, Tree};

use super::{check_size, checked_rel, exists};
use crate::cli::CliError;
use crate::git::{self, Identity};
use crate::mcp::refuse_outside;

/// The prefix a bare `--review-branch` name gets: the default of the app setting
/// `reviewBranchPrefix`, which the CLI cannot read reliably.
pub(crate) const DEFAULT_PREFIX: &str = "claude/";

/// The full branch name of the flag value: as given when it holds a `/`, else below
/// [`DEFAULT_PREFIX`].
pub(crate) fn branch_name(name: &str) -> String {
    if name.contains('/') {
        name.to_string()
    } else {
        format!("{DEFAULT_PREFIX}{name}")
    }
}

/// The full branch name of `--review-branch <name>` for the vault at `root`, checked at start: a
/// valid branch name, a Git repository with a commit, and not the checked-out branch.
pub(crate) fn checked_branch(root: &Path, name: &str) -> Result<String, CliError> {
    let full = branch_name(name);
    if !git2::Branch::name_is_valid(&full).unwrap_or(false) {
        return Err(CliError::Usage(format!(
            "--review-branch {name}: {full} is not a valid branch name"
        )));
    }
    let repo = Repository::open(root).map_err(|_| {
        CliError::Failed(format!(
            "{}: not a Git repository; --review-branch needs one",
            root.display()
        ))
    })?;
    let head = repo
        .head()
        .ok()
        .filter(|h| h.peel_to_commit().is_ok())
        .ok_or_else(|| {
            CliError::Failed(format!(
                "{}: the repository has no commit yet; --review-branch branches from one",
                root.display()
            ))
        })?;
    if head.name().ok() == Some(ref_name(&full).as_str()) {
        return Err(CliError::Usage(format!(
            "--review-branch {name}: {full} is the checked-out branch; name a branch of its own"
        )));
    }
    Ok(full)
}

fn ref_name(branch: &str) -> String {
    format!("refs/heads/{branch}")
}

fn e(err: git2::Error) -> String {
    err.message().to_owned()
}

/// The commit a call builds on, read once per call.
#[derive(Clone, Copy)]
enum Base {
    /// The branch exists and points here.
    Tip(Oid),
    /// The branch does not exist yet; it is created from this commit (`HEAD`).
    Head(Oid),
}

impl Base {
    fn commit(self) -> Oid {
        match self {
            Base::Tip(id) | Base::Head(id) => id,
        }
    }
}

/// One tool call on the review branch `name`. Made per call: the first read fixes the tip that
/// the commit of the call must still find.
pub(crate) struct BranchTarget {
    name: String,
    tool: &'static str,
    base: Cell<Option<Base>>,
}

impl BranchTarget {
    pub(crate) fn new(name: &str, tool: &'static str) -> Self {
        Self {
            name: name.to_string(),
            tool,
            base: Cell::new(None),
        }
    }

    pub(crate) fn name(&self) -> &str {
        &self.name
    }

    fn repo(root: &Path) -> Result<Repository, String> {
        Repository::open(root)
            .map_err(|_| "the vault is not a Git repository; nothing was written".to_string())
    }

    /// The commit this call builds on: the branch tip, else `HEAD`; the first answer stays.
    fn base(&self, repo: &Repository) -> Result<Base, String> {
        if let Some(base) = self.base.get() {
            return Ok(base);
        }
        let base = match repo.find_reference(&ref_name(&self.name)) {
            Ok(r) => Base::Tip(r.peel_to_commit().map_err(e)?.id()),
            Err(err) if err.code() == ErrorCode::NotFound => Base::Head(
                repo.head()
                    .and_then(|h| h.peel_to_commit())
                    .map_err(|_| "the repository has no commit; nothing was written".to_string())?
                    .id(),
            ),
            Err(err) => return Err(e(err)),
        };
        self.base.set(Some(base));
        Ok(base)
    }

    fn tree<'r>(&self, repo: &'r Repository) -> Result<Tree<'r>, String> {
        let base = self.base(repo)?;
        repo.find_commit(base.commit())
            .and_then(|c| c.tree())
            .map_err(e)
    }

    /// The text of the file `rel` (normalised, vault-relative) in the tree of the base; `None`
    /// when it is not there. A symlink, a folder or a submodule there is no note.
    fn text_at(&self, repo: &Repository, rel: &str) -> Result<Option<String>, String> {
        let tree = self.tree(repo)?;
        let entry = match tree.get_path(Path::new(rel)) {
            Ok(entry) => entry,
            Err(err) if err.code() == ErrorCode::NotFound => return Ok(None),
            Err(err) => return Err(format!("{rel}: {}", e(err))),
        };
        if entry.kind() != Some(ObjectType::Blob) || !is_file_mode(entry.filemode()) {
            return Err(format!("{rel}: not a note file (.md) on {}", self.name));
        }
        let blob = repo.find_blob(entry.id()).map_err(e)?;
        String::from_utf8(blob.content().to_vec())
            .map(Some)
            .map_err(|_| format!("{rel}: the note is not UTF-8 text"))
    }

    /// The text of the note `rel` on the branch; `None` when it is not there.
    pub(crate) fn read(&self, root: &Path, rel: &str) -> Result<Option<String>, String> {
        let rel = checked_rel(rel)?;
        self.text_at(&Self::repo(root)?, &rel)
    }

    /// The text of any file `rel` on the branch (a template, which may lie in a hidden folder);
    /// `None` when it is not there.
    pub(crate) fn read_file(&self, root: &Path, rel: &str) -> Result<Option<String>, String> {
        refuse_outside(rel)?;
        let rel = tree_path(rel);
        if rel.is_empty() {
            return Ok(None);
        }
        self.text_at(&Self::repo(root)?, &rel)
    }

    /// The vault-relative paths of the notes on the branch, hidden folders left out.
    pub(crate) fn notes(&self, root: &Path) -> Result<Vec<String>, String> {
        let repo = Self::repo(root)?;
        let tree = self.tree(&repo)?;
        let mut out = Vec::new();
        tree.walk(git2::TreeWalkMode::PreOrder, |dir, entry| {
            let name = entry.name().unwrap_or("");
            if name.starts_with('.') {
                return git2::TreeWalkResult::Skip;
            }
            if entry.kind() == Some(ObjectType::Blob)
                && is_file_mode(entry.filemode())
                && name.to_ascii_lowercase().ends_with(".md")
            {
                out.push(format!("{dir}{name}"));
            }
            git2::TreeWalkResult::Ok
        })
        .map_err(e)?;
        Ok(out)
    }

    /// Creates the note `rel` on the branch; refused when the branch tip has a file of that name.
    /// Runs under the lock of the vault, like every write of this target (#1658).
    pub(crate) fn create(&self, root: &Path, rel: &str, content: &str) -> Result<String, String> {
        let rel = checked_rel(rel)?;
        check_size(content)?;
        git::lock::locked(root, || {
            let repo = Self::repo(root)?;
            let tree = self.tree(&repo)?;
            if tree.get_path(Path::new(&rel)).is_ok() {
                return Err(exists(&rel));
            }
            self.commit(&repo, &tree, &rel, content)
        })?;
        Ok(rel)
    }

    /// Replaces the note `rel` on the branch, when it still holds `expected`.
    pub(crate) fn replace(
        &self,
        root: &Path,
        rel: &str,
        expected: &str,
        content: &str,
    ) -> Result<(), String> {
        let rel = checked_rel(rel)?;
        check_size(content)?;
        git::lock::locked(root, || {
            let repo = Self::repo(root)?;
            match self.text_at(&repo, &rel)? {
                None => Err(format!("{rel}: no such note on {}", self.name)),
                Some(text) if text != expected => Err(format!(
                    "{rel}: the note changed since it was read; nothing was written"
                )),
                Some(_) => {
                    let tree = self.tree(&repo)?;
                    self.commit(&repo, &tree, &rel, content)
                }
            }
        })
    }

    /// Commits `tree` with `content` at `rel` onto the base and moves the branch ref there, when
    /// it still points to the base. A call that changes nothing adds no commit.
    fn commit(
        &self,
        repo: &Repository,
        tree: &Tree,
        rel: &str,
        content: &str,
    ) -> Result<(), String> {
        let refname = ref_name(&self.name);
        if repo
            .head()
            .ok()
            .and_then(|h| h.name().ok().map(str::to_owned))
            == Some(refname.clone())
        {
            return Err(format!(
                "{} is checked out now; nothing was written to the working branch",
                self.name
            ));
        }
        let blob = repo.blob(content.as_bytes()).map_err(e)?;
        let parts: Vec<&str> = rel.split('/').collect();
        let new_tree = with_blob(repo, Some(tree), &parts, blob)?;
        if new_tree == tree.id() {
            return Ok(());
        }
        let base = self.base(repo)?;
        let parent = repo.find_commit(base.commit()).map_err(e)?;
        let fallback = Identity {
            name: "Nixe MCP".into(),
            email: "nixe-mcp@localhost".into(),
        };
        let sig = git::signature(repo, Some(&fallback))?;
        let message = format!("mcp: {} {rel}", self.tool);
        let new_tree = repo.find_tree(new_tree).map_err(e)?;
        let id = repo
            .commit(None, &sig, &sig, &message, &new_tree, &[&parent])
            .map_err(e)?;
        let moved = match base {
            Base::Tip(old) => repo.reference_matching(&refname, id, true, old, &message),
            Base::Head(_) => repo.reference(&refname, id, false, &message),
        };
        match moved {
            Ok(_) => Ok(()),
            Err(err) if matches!(err.code(), ErrorCode::Modified | ErrorCode::Exists) => {
                Err(format!(
                    "{}: the branch moved; retry (nothing was committed)",
                    self.name
                ))
            }
            Err(err) => Err(e(err)),
        }
    }
}

/// A regular or executable file; a symlink (`0o120000`) or a submodule is no note.
fn is_file_mode(mode: i32) -> bool {
    mode == 0o100644 || mode == 0o100755
}

/// `rel` with forward slashes and without empty or `.` parts.
fn tree_path(rel: &str) -> String {
    rel.split(['/', '\\'])
        .filter(|p| !p.is_empty() && *p != ".")
        .collect::<Vec<_>>()
        .join("/")
}

/// The id of `tree` with `blob` at the path `parts`; missing folders are added. A file where a
/// folder of the path should be is an error.
fn with_blob(
    repo: &Repository,
    tree: Option<&Tree>,
    parts: &[&str],
    blob: Oid,
) -> Result<Oid, String> {
    let (name, rest) = parts.split_first().ok_or("empty path")?;
    let mut builder = repo.treebuilder(tree).map_err(e)?;
    let existing = tree.and_then(|t| t.get_name(name));
    if rest.is_empty() {
        let mode = existing
            .map(|en| en.filemode())
            .filter(|m| *m == 0o100755)
            .unwrap_or(0o100644);
        builder.insert(name, blob, mode).map_err(e)?;
    } else {
        let sub = match existing {
            Some(en) if en.kind() == Some(ObjectType::Tree) => {
                Some(repo.find_tree(en.id()).map_err(e)?)
            }
            Some(_) => return Err(format!("{name}: not a folder on the branch")),
            None => None,
        };
        let id = with_blob(repo, sub.as_ref(), rest, blob)?;
        builder.insert(name, id, 0o040000).map_err(e)?;
    }
    builder.write().map_err(e)
}

#[cfg(test)]
mod tests {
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
}
