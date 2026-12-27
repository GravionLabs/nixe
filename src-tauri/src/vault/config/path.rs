//! The paths of the configuration: vault-relative, or relative to the note.

use std::path::{Component, Path};

/// A folder relative to the note (`.`, `./`, `./<sub>`): `Some(Ok(sub))` with the subfolder (empty
/// for the folder of the note), `Some(Err(()))` when the subfolder leaves the vault, `None` when the
/// value is not relative to the note.
pub(crate) fn note_relative(raw: &str) -> Option<Result<String, ()>> {
    let value = raw.trim().replace('\\', "/");
    let tail = if value == "." {
        ""
    } else {
        value.strip_prefix("./")?
    };
    if tail.trim_start().starts_with('/') {
        return Some(Err(()));
    }
    Some(vault_path(tail).map(Option::unwrap_or_default))
}

/// A vault-relative path with forward slashes and without outer slashes. `None` for an empty one;
/// `Err` for one that leaves the vault (`..`, a drive or an absolute path).
pub(crate) fn vault_path(raw: &str) -> Result<Option<String>, ()> {
    let path = raw.trim().replace('\\', "/");
    let trimmed = path.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(None);
    }
    // A leading `/` is the vault root, as in Obsidian; a drive or a UNC path is outside.
    let outside = path.starts_with("//")
        || path.as_bytes().get(1) == Some(&b':')
        || Path::new(trimmed)
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)));
    if outside {
        return Err(());
    }
    Ok(Some(trimmed.to_string()))
}
