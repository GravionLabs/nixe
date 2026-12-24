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
        // This blob would be the content without the filter of Git LFS (#1854).
        if git::lfs::is_lfs(repo, Path::new(rel)) {
            return Err(format!(
                "{rel} is tracked by Git LFS; nothing was written to {}",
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
mod tests;
