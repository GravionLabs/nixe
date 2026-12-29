//! Vault detection and the in-memory file list used to resolve `[[wikilinks]]`.
//! Detection is read-only; the one write on open is the import of `.obsidian/` into `.nixe/` (`import`).

use std::path::{Path, PathBuf};

use ignore::gitignore::Gitignore;
use ignore::WalkBuilder;

// Not called yet: the vault index (a later item of the same feature) is the first user.
pub mod composer;
pub mod config;
pub mod frontmatter;
pub mod import;
pub mod mentions;
pub mod meta;
pub mod ops;
// Not called yet: the command line (#1098) and the Tauri commands (#1099) are its first users.
#[expect(dead_code, reason = "not every item of the module has a caller")]
pub mod profile;
pub mod relink;
pub mod replace;
pub mod resolve;
pub mod retag;

pub(crate) const SKIPPED_DIRS: &[&str] = &[".obsidian", ".git", ".trash"];

/// The topmost ancestor of `path` (or `path` itself) that contains `.obsidian/`;
/// without one, the opened folder (or the file's folder) is the vault root.
pub fn find_vault_root(path: &Path) -> PathBuf {
    let start = if path.is_dir() {
        path
    } else {
        path.parent().unwrap_or(path)
    };
    start
        .ancestors()
        .filter(|dir| dir.join(".obsidian").is_dir())
        .last()
        .unwrap_or(start)
        .to_path_buf()
}

/// A file found by `walk_vault`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultFile {
    /// Relative to the vault root, forward slashes.
    pub path: String,
    pub size: u64,
    /// Modification time in nanoseconds since the Unix epoch (0 when unknown).
    pub mtime_ns: i64,
    /// Creation time like `mtime_ns`; the modification time where the file system has none.
    pub ctime_ns: i64,
}

/// A time of the file system in nanoseconds since the Unix epoch, as the index stores it.
pub(crate) fn nanos(time: std::io::Result<std::time::SystemTime>) -> Option<i64> {
    time.ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as i64)
}

#[cfg(test)]
thread_local! {
    /// How often [`walk_vault`] ran on this thread: a test counts the walks of an operation.
    pub(crate) static WALKS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Every file below `root`, sorted by path.
/// `.obsidian/`, `.git/`, `.trash/` and `.gitignore`d paths are skipped.
pub fn walk_vault(root: &Path) -> Vec<VaultFile> {
    #[cfg(test)]
    WALKS.with(|n| n.set(n.get() + 1));
    let mut files: Vec<VaultFile> = WalkBuilder::new(root)
        .hidden(false)
        // `.gitignore` applies even where there is no `.git` directory.
        .require_git(false)
        .git_global(false)
        .git_exclude(false)
        .filter_entry(|entry| {
            let skipped = entry.depth() > 0
                && entry.file_type().is_some_and(|t| t.is_dir())
                && entry
                    .file_name()
                    .to_str()
                    .is_some_and(|n| SKIPPED_DIRS.contains(&n));
            !skipped
        })
        .build()
        .flatten()
        .filter(|entry| entry.file_type().is_some_and(|t| t.is_file()))
        .filter_map(|entry| {
            let rel = entry.path().strip_prefix(root).ok()?;
            let meta = entry.metadata().ok()?;
            Some(described(rel.to_string_lossy().replace('\\', "/"), &meta))
        })
        .collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    files
}

fn described(path: String, meta: &std::fs::Metadata) -> VaultFile {
    let mtime_ns = nanos(meta.modified()).unwrap_or(0);
    VaultFile {
        path,
        size: meta.len(),
        mtime_ns,
        ctime_ns: nanos(meta.created()).unwrap_or(mtime_ns),
    }
}

/// The file `walk_vault` lists as `rel`, `None` when it lists none. Reads no folder: only the
/// metadata of the file and the folders above it, and their `.gitignore` and `.ignore` files.
pub fn vault_file(root: &Path, rel: &str) -> Option<VaultFile> {
    let parts: Vec<&str> = rel.split('/').collect();
    let (_, folders) = parts.split_last()?;
    if folders.iter().any(|f| SKIPPED_DIRS.contains(f)) {
        return None;
    }
    // The walk reads the rules of the folders above the root by their real path.
    let mut path = root.canonicalize().ok()?;
    // The rules of the folders passed so far, the outermost first.
    let mut rules: Vec<(Gitignore, Gitignore)> =
        path.ancestors().skip(1).map(ignore_rules).collect();
    rules.reverse();
    let mut meta = None;
    for (i, part) in parts.iter().enumerate() {
        rules.push(ignore_rules(&path));
        path.push(part);
        // A link is not followed, as by the walk.
        let found = std::fs::symlink_metadata(&path).ok()?;
        let is_folder = i < folders.len();
        if found.is_dir() != is_folder || (!is_folder && !found.is_file()) {
            return None;
        }
        if is_ignored(&rules, &path, is_folder) {
            return None;
        }
        meta = Some(found);
    }
    Some(described(rel.to_string(), &meta?))
}

/// The `.ignore` and the `.gitignore` rules of `folder`; empty where there is no such file.
fn ignore_rules(folder: &Path) -> (Gitignore, Gitignore) {
    let read = |name: &str| Gitignore::new(folder.join(name)).0;
    (read(".ignore"), read(".gitignore"))
}

/// As the walk decides: of the rules that match, one of an `.ignore` file beats any of a
/// `.gitignore` file, and of two of one kind the nearer folder wins.
fn is_ignored(rules: &[(Gitignore, Gitignore)], path: &Path, is_folder: bool) -> bool {
    let nearest = rules.iter().rev();
    nearest
        .clone()
        .map(|(own, _)| own)
        .chain(nearest.map(|(_, git)| git))
        .map(|r| r.matched(path, is_folder))
        .find(|m| !m.is_none())
        .is_some_and(|m| m.is_ignore())
}

/// Every file below `root` as a relative path with forward slashes, sorted.
pub fn list_vault_files(root: &Path) -> Vec<String> {
    walk_vault(root).into_iter().map(|f| f.path).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    fn temp_dir(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-vault-{name}-"))
    }

    /// Sorted (path, content) pairs of everything below `root`, for before/after comparisons.
    fn snapshot(root: &Path) -> Vec<(String, Option<String>)> {
        let mut out = Vec::new();
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            for entry in fs::read_dir(dir).unwrap().flatten() {
                let p = entry.path();
                let rel = p.strip_prefix(root).unwrap().to_string_lossy().into_owned();
                if p.is_dir() {
                    out.push((rel, None));
                    stack.push(p);
                } else {
                    out.push((rel, Some(fs::read_to_string(&p).unwrap())));
                }
            }
        }
        out.sort();
        out
    }

    #[test]
    fn root_is_folder_with_obsidian_dir() {
        let root = temp_dir("present");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(root.join("notes")).unwrap();
        assert_eq!(find_vault_root(&root.join("notes")), root.to_path_buf());
        assert_eq!(
            find_vault_root(&root.join("notes/a.md")),
            root.to_path_buf()
        );
    }

    #[test]
    fn root_without_obsidian_is_the_opened_folder() {
        let root = temp_dir("absent");
        fs::create_dir_all(root.join("notes")).unwrap();
        assert_eq!(find_vault_root(&root.join("notes")), root.join("notes"));
    }

    #[test]
    fn nested_vaults_resolve_to_the_topmost() {
        let root = temp_dir("nested");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(root.join("inner/.obsidian")).unwrap();
        assert_eq!(find_vault_root(&root.join("inner")), root.to_path_buf());
    }

    #[test]
    fn lists_files_and_skips_internal_and_ignored_paths() {
        let root = temp_dir("list");
        for dir in [".obsidian", ".git", ".trash", "sub", "build"] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            "a.md",
            "sub/b.md",
            ".obsidian/app.json",
            ".git/HEAD",
            ".trash/old.md",
            "build/out.md",
            "secret.md",
        ] {
            fs::write(root.join(file), "x").unwrap();
        }
        fs::write(root.join(".gitignore"), "build/\nsecret.md\n").unwrap();
        assert_eq!(
            list_vault_files(&root),
            vec![".gitignore", "a.md", "sub/b.md"]
        );
    }

    #[test]
    fn one_file_is_looked_up_as_the_walk_lists_it() {
        let base = temp_dir("one");
        let root = base.join("vault");
        for dir in [".git", "sub/deep", "build", "keep"] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        let files = [
            "a.md",
            "secret.md",
            "outer.md",
            "x.log",
            "keep/x.log",
            "keep/y.tmp",
            "sub/b.md",
            "sub/secret.md",
            "sub/deep/anchored.md",
            "sub/anchored.md",
            "build/out.md",
            ".git/HEAD",
        ];
        for file in files {
            fs::write(root.join(file), "x").unwrap();
        }
        // Rules above the root count too.
        fs::write(base.join(".gitignore"), "outer.md\n").unwrap();
        fs::write(root.join(".gitignore"), "build/\nsecret.md\n*.log\n").unwrap();
        fs::write(root.join("keep/.gitignore"), "!x.log\n*.tmp\n").unwrap();
        fs::write(root.join("sub/.gitignore"), "!secret.md\n/anchored.md\n").unwrap();
        fs::write(root.join(".ignore"), "!keep/y.tmp\n").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("a.md"), root.join("link.md")).unwrap();
            std::os::unix::fs::symlink(root.join("sub"), root.join("linked")).unwrap();
        }
        let walked = walk_vault(&root);
        let others = ["link.md", "linked/b.md", "gone.md", "sub", "a.md/b"];
        for rel in files.iter().chain(&others) {
            let listed = walked.iter().find(|f| f.path == *rel).cloned();
            assert_eq!(vault_file(&root, rel), listed, "{rel}");
        }
        assert!(vault_file(&root, "sub/secret.md").is_some());
        assert!(vault_file(&root, "outer.md").is_none());
    }

    #[test]
    fn opening_a_vault_leaves_it_unchanged() {
        let root = temp_dir("readonly");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian/app.json"), "{}").unwrap();
        fs::write(root.join("a.md"), "[[b]]").unwrap();
        let before = snapshot(&root);
        let found = find_vault_root(&root);
        let _ = list_vault_files(&found);
        assert_eq!(snapshot(&root), before);
    }
}
