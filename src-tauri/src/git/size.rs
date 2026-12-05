//! The size of the `.git` directory and the largest attachments of the working tree (#760).
//! Read only: nothing is changed or removed.

use std::path::Path;

use serde::Serialize;

use crate::vault::resolve::is_markdown_path;

/// How many of the largest attachments the hint lists.
const LARGEST: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFile {
    /// Path relative to the vault root.
    pub path: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSize {
    /// Size of the `.git` directory in bytes.
    pub git_bytes: u64,
    /// The largest non-Markdown files of the working tree, biggest first; empty while the
    /// repository is within `limit_bytes`.
    pub largest: Vec<LargeFile>,
}

fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

/// The size of `.git` under `root`; `None` without a `.git` directory. The working tree is
/// only walked (honoring `.gitignore`) when `.git` is above `limit_bytes`.
pub fn repo_size(root: &Path, limit_bytes: u64) -> Option<RepoSize> {
    let git = root.join(".git");
    if !git.is_dir() {
        return None;
    }
    let git_bytes = dir_size(&git);
    let mut largest = Vec::new();
    if git_bytes > limit_bytes {
        for entry in ignore::WalkBuilder::new(root).build().flatten() {
            let Ok(rel) = entry.path().strip_prefix(root) else {
                continue;
            };
            let rel = rel.to_string_lossy().replace('\\', "/");
            if !entry.file_type().is_some_and(|t| t.is_file()) || is_markdown_path(&rel) {
                continue;
            }
            if let Ok(m) = entry.metadata() {
                largest.push(LargeFile {
                    path: rel,
                    size: m.len(),
                });
            }
        }
        largest.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.path.cmp(&b.path)));
        largest.truncate(LARGEST);
    }
    Some(RepoSize { git_bytes, largest })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    fn vault() -> TestDir {
        let dir = TestDir::new("nixe-gitsize-");
        fs::create_dir(dir.join(".git")).unwrap();
        fs::write(dir.join(".git/pack"), vec![0u8; 1000]).unwrap();
        fs::write(dir.join("a.md"), vec![0u8; 5000]).unwrap();
        fs::write(dir.join("small.png"), vec![0u8; 10]).unwrap();
        fs::create_dir(dir.join("assets")).unwrap();
        fs::write(dir.join("assets/big.pdf"), vec![0u8; 300]).unwrap();
        dir
    }

    #[test]
    fn without_a_git_directory_there_is_no_size() {
        let dir = TestDir::new("nixe-gitsize-");
        assert_eq!(repo_size(&dir, 0), None);
    }

    #[test]
    fn within_the_limit_no_attachments_are_listed() {
        let dir = vault();
        let size = repo_size(&dir, 1000).unwrap();
        assert_eq!(size.git_bytes, 1000);
        assert!(size.largest.is_empty());
    }

    #[test]
    fn above_the_limit_the_largest_attachments_are_listed_and_nothing_changes() {
        let dir = vault();
        let size = repo_size(&dir, 999).unwrap();
        let paths: Vec<_> = size.largest.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["assets/big.pdf", "small.png"]);
        assert_eq!(size.largest[0].size, 300);
        assert_eq!(fs::read(dir.join("assets/big.pdf")).unwrap().len(), 300);
        assert_eq!(fs::read(dir.join(".git/pack")).unwrap().len(), 1000);
    }
}
