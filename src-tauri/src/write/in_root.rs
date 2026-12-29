//! Paths inside a folder whose content another person may have prepared (a shared vault).

use std::fs;
use std::io::{Error, ErrorKind, Result};
use std::path::{Component, Path, PathBuf};

use super::write_atomic;

/// [`write_atomic`] for a file at `path` inside `root` (a vault, a worktree, an export folder),
/// whose content another person may have prepared: the missing folders are created, a folder link
/// that leads out of `root` is refused, and a link at the file itself is replaced, not followed.
pub(crate) fn write_in_root(root: &Path, path: &Path, content: &[u8]) -> Result<()> {
    write_atomic(&create_parents_in_root(root, path)?, content)
}

/// The path to write for `path` inside `root`, with its folders created; an error when a folder
/// of it resolves to a place outside `root`.
pub(crate) fn create_parents_in_root(root: &Path, path: &Path) -> Result<PathBuf> {
    parents_in_root(root, path, true)
}

/// The path to read, replace or delete for `path` inside `root`, which need not exist: nothing is
/// created. An error when a folder of it, or a link at the file itself, leads out of `root`.
pub(crate) fn resolve_in_root(root: &Path, path: &Path) -> Result<PathBuf> {
    let target = parents_in_root(root, path, false)?;
    match dunce::canonicalize(&target) {
        Ok(real) if !real.starts_with(dunce::canonicalize(root)?) => Err(outside(root, path)),
        Err(e) if !matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => Err(e),
        _ => Ok(target),
    }
}

fn outside(root: &Path, path: &Path) -> Error {
    Error::new(
        ErrorKind::PermissionDenied,
        format!("outside {}: {}", root.display(), path.display()),
    )
}

fn parents_in_root(root: &Path, path: &Path, create: bool) -> Result<PathBuf> {
    let outside = || outside(root, path);
    let relative = path.strip_prefix(root).map_err(|_| outside())?;
    let mut parts: Vec<_> = relative.components().collect();
    let name = match parts.pop() {
        Some(Component::Normal(name)) => name,
        _ => return Err(outside()),
    };
    let real_root = dunce::canonicalize(root)?;
    let mut dir = real_root.clone();
    for part in parts {
        let Component::Normal(part) = part else {
            return Err(outside());
        };
        dir.push(part);
        match fs::symlink_metadata(&dir) {
            Ok(meta) if meta.file_type().is_symlink() => {
                dir = dunce::canonicalize(&dir)?;
                if !dir.starts_with(&real_root) {
                    return Err(outside());
                }
            }
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => {
                if create {
                    fs::create_dir(&dir)?;
                }
            }
            Err(e) => return Err(e),
        }
    }
    Ok(dir.join(name))
}
