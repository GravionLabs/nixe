//! Makes the folder of a new vault a Git repository (#1100): the `.gitignore` block of
//! `docs/vault-git.md`, one commit of everything created, optionally a remote `origin`.

use std::path::Path;

use git2::{Repository, RepositoryInitOptions};

use super::commit::add_all_files;
use super::{e, write_failed, Identity};
use crate::command_error::CommandError;

/// The `.gitignore` block of `docs/vault-git.md`; a test keeps both the same.
pub(crate) const GITIGNORE: &str = "# Nixe
.nixe/local/
.*.nixe-tmp
.trash/

# Sync tools and the OS
.DS_Store
.stfolder/
.stversions/

# Obsidian and the agent: state of one machine
.obsidian/workspace*.json
.claude/settings.local.json
";

/// Turns `root` into a Git repository with the `.gitignore` block and a first commit of its
/// files on the branch `main`; the working tree is clean afterwards. `remote` becomes `origin`
/// (nothing is pushed here: the first sync pushes `main` and makes `origin/main` its upstream).
/// LFS files stay out of the commit and so stay open (#1854).
/// Refuses a folder that already is a repository. Returns the id of the commit.
pub fn init_vault(
    root: &Path,
    remote: Option<&str>,
    fallback: Option<&Identity>,
) -> Result<String, CommandError> {
    if root.join(".git").exists() {
        return Err(CommandError::plain(
            "the folder is a Git repository already",
        ));
    }
    let gitignore = root.join(".gitignore");
    // Only a new file: whatever has that name already, a link included, stays as it is.
    match std::fs::File::create_new(&gitignore) {
        Ok(mut file) => std::io::Write::write_all(&mut file, GITIGNORE.as_bytes())
            .map_err(write_failed(Path::new(".gitignore")))?,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(write_failed(Path::new(".gitignore"))(e)),
    }
    // Always `main`, whatever `init.defaultBranch` says: the first sync pushes this branch.
    let mut options = RepositoryInitOptions::new();
    options.initial_head("main").map_err(e)?;
    let repo = Repository::init_opts(root, &options).map_err(e)?;
    if let Some(url) = remote.map(str::trim).filter(|u| !u.is_empty()) {
        repo.remote("origin", url).map_err(e)?;
    }
    let mut index = repo.index().map_err(e)?;
    add_all_files(&repo, &mut index).map_err(e)?;
    index.write().map_err(e)?;
    let tree = repo.find_tree(index.write_tree().map_err(e)?).map_err(e)?;
    let sig = super::signature(&repo, fallback)?;
    let oid = repo
        .commit(
            Some("HEAD"),
            &sig,
            &sig,
            "Create the vault with Nixe",
            &tree,
            &[],
        )
        .map_err(e)?;
    Ok(oid.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn identity() -> Identity {
        Identity {
            name: "Nixe Test".into(),
            email: "test@example.com".into(),
        }
    }

    #[test]
    fn the_block_is_the_one_of_the_docs() {
        let docs = include_str!("../../../docs/vault-git.md");
        let start = docs.find("```gitignore\n").unwrap() + "```gitignore\n".len();
        let block = &docs[start..docs[start..].find("```").unwrap() + start];
        assert_eq!(block, GITIGNORE);
    }

    #[test]
    fn a_vault_gets_one_commit_and_a_clean_tree() {
        let dir = TestDir::new("nixe-git-init-");
        std::fs::create_dir_all(dir.join(".nixe")).unwrap();
        std::fs::create_dir_all(dir.join(".nixe/local")).unwrap();
        std::fs::write(dir.join(".nixe/config.json"), "{}").unwrap();
        std::fs::write(dir.join(".nixe/local/state"), "x").unwrap();
        std::fs::write(dir.join("Welcome.md"), "# Hi\n").unwrap();
        let id = init_vault(&dir, None, Some(&identity())).unwrap();
        let repo = Repository::open(&*dir).unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.id().to_string(), id);
        assert_eq!(head.parent_count(), 0);
        let tree = head.tree().unwrap();
        assert!(tree.get_path(Path::new(".gitignore")).is_ok());
        assert!(tree.get_path(Path::new("Welcome.md")).is_ok());
        assert!(tree.get_path(Path::new(".nixe/config.json")).is_ok());
        assert!(tree.get_path(Path::new(".nixe/local/state")).is_err());
        assert_eq!(
            std::fs::read_to_string(dir.join(".gitignore")).unwrap(),
            GITIGNORE
        );
        let mut options = git2::StatusOptions::new();
        options.include_untracked(true).include_ignored(false);
        let status = repo.statuses(Some(&mut options)).unwrap();
        let dirty: Vec<_> = status
            .iter()
            .map(|s| (s.path().map(str::to_string), s.status()))
            .collect();
        assert!(dirty.is_empty(), "the tree is clean: {dirty:?}");
        assert!(repo.find_remote("origin").is_err());
    }

    #[test]
    fn a_folder_with_a_repository_in_a_subfolder_becomes_a_vault() {
        let dir = TestDir::new("nixe-git-init-");
        std::fs::write(dir.join("a.md"), "a").unwrap();
        crate::git::test_support::nested_repo(&dir, "clone");
        init_vault(&dir, None, Some(&identity())).unwrap();
        let repo = Repository::open(&*dir).unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_path(Path::new("a.md")).is_ok());
        assert!(tree.get_path(Path::new("clone")).is_err());
    }

    #[test]
    fn the_branch_of_a_new_vault_is_main() {
        let dir = TestDir::new("nixe-git-init-");
        std::fs::write(dir.join("a.md"), "a").unwrap();
        init_vault(&dir, Some("https://example.com/v.git"), Some(&identity())).unwrap();
        let repo = Repository::open(&*dir).unwrap();
        assert_eq!(repo.head().unwrap().name(), Ok("refs/heads/main"));
    }

    #[test]
    fn a_remote_becomes_origin_and_a_repository_is_refused() {
        let dir = TestDir::new("nixe-git-init-");
        std::fs::write(dir.join("a.md"), "a").unwrap();
        init_vault(&dir, Some(" https://example.com/v.git "), Some(&identity())).unwrap();
        let repo = Repository::open(&*dir).unwrap();
        assert_eq!(
            repo.find_remote("origin").unwrap().url(),
            Ok("https://example.com/v.git")
        );
        assert!(init_vault(&dir, None, Some(&identity())).is_err());
    }
}
