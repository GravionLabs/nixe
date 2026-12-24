//! Structural operations as one Git commit each (#241): rename, move, delete, merge and
//! extract. In a Git vault the open changes are committed first, then the operation runs and
//! its changes are committed with a message that names it, so `git revert` undoes exactly it.
//! Without Git the operation just runs.

use std::path::Path;

use super::{config, relink};
use crate::git::{self, Identity, Operation};
use crate::links::{self, follow};

/// `path` relative to the vault root with forward slashes, as it appears in a commit message.
pub fn display(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// `, links in N notes` for N > 0.
pub fn links_suffix(notes: usize) -> String {
    match notes {
        0 => String::new(),
        1 => ", links in 1 note".into(),
        n => format!(", links in {n} notes"),
    }
}

/// `rename` when the folder stays, `move` when the note changes its folder.
pub fn rename_kind(from: &str, to: &str) -> &'static str {
    let dir = |p: &str| p.rsplit_once('/').map(|(d, _)| d.to_owned());
    if dir(from) == dir(to) {
        "rename"
    } else {
        "move"
    }
}

/// The result of an operation and the commit it made.
#[derive(Debug, serde::Serialize)]
pub struct Done<T> {
    pub value: T,
    /// `None` without Git, when nothing was to commit (ignored files) or the commit failed:
    /// there is nothing to undo then.
    pub operation: Option<Operation>,
}

/// Runs `op` between a checkpoint and the commit of the operation. `describe` returns the kind
/// (`rename`, ...) and the first line of the message from the result of `op`. The whole of it
/// runs under the lock of the vault (#1588), so no sync commits half of the operation.
pub fn commit_around<T>(
    root: &Path,
    reason: &str,
    fallback: Option<&Identity>,
    op: impl FnOnce() -> Result<T, String>,
    describe: impl FnOnce(&T) -> (&'static str, String),
) -> Result<T, String> {
    commit_around_done(root, reason, fallback, op, describe).map(|done| done.value)
}

/// [`commit_around`] with the commit it made.
pub fn commit_around_done<T>(
    root: &Path,
    reason: &str,
    fallback: Option<&Identity>,
    op: impl FnOnce() -> Result<T, String>,
    describe: impl FnOnce(&T) -> (&'static str, String),
) -> Result<Done<T>, String> {
    git::lock::locked(root, || {
        let git = git::checkpoint(root, reason, fallback)?;
        let value = op()?;
        let mut operation = None;
        if git {
            let (kind, summary) = describe(&value);
            // The operation is done: a failing commit must not hide it from the UI.
            operation = git::commit_operation(root, kind, &summary, fallback).unwrap_or_else(|e| {
                log::warn!("the commit of the {kind} failed: {e}");
                None
            });
        }
        Ok(Done { value, operation })
    })
}

/// Renames or moves a file or folder and rewrites the links to it, as one operation (#241).
/// The roles of `.nixe/config.json` follow in the same operation, so the commit (and its undo)
/// holds both. So do the archive files of a link note (#1839): they are ignored by Git, so the
/// commit lists them.
pub fn rename(
    root: &Path,
    from: &Path,
    to: &Path,
    fallback: Option<&Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<relink::Change>, String> {
    rename_operation(root, from, to, fallback, referrers).map(|done| done.value)
}

/// [`rename`] with the commit it made.
pub fn rename_operation(
    root: &Path,
    from: &Path,
    to: &Path,
    fallback: Option<&Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Done<Vec<relink::Change>>, String> {
    let (rel_from, rel_to) = (display(root, from), display(root, to));
    let kind = rename_kind(&rel_from, &rel_to);
    // Not for paths outside the vault or into itself, which the rename refuses.
    let inside = from.starts_with(root) && to.starts_with(root);
    // A restore from the trash is not a move: the deleted files have their own way back.
    let in_trash = |p: &str| p == ".trash" || p.starts_with(".trash/");
    let follows = inside && from != root && !in_trash(&rel_from) && !in_trash(&rel_to);
    if inside && from != root && !to.starts_with(from) {
        links::ignore_moved_archives(root, &rel_from, &rel_to)?;
    }
    let mut unlinked = None;
    let folder = from.is_dir();
    if follows && !folder && follow::has_archive(root, &rel_from) {
        let parent = rel_to.rsplit_once('/').map_or("", |(dir, _)| dir);
        let archive = format!("{parent}/{}", links::ARCHIVE_DIR);
        git::gitignore_ensure(root, &archive)?;
    }
    let done = commit_around_done(
        root,
        kind,
        fallback,
        || {
            let mut steps = match follows && folder {
                true => follow::folder_steps(root, &rel_from, &rel_to),
                false => Vec::new(),
            };
            let renamed = relink::rename_relinking(root, from, to, referrers)?;
            // The rename happened: everything else follows before the skipped notes are reported.
            unlinked = renamed.unlinked;
            if follows && !folder {
                steps = follow::follow_note(root, &rel_from, &rel_to);
            }
            if let Err(e) = config::rename_roles(root, &rel_from, &rel_to) {
                return Err(format!(
                    "renamed, but the folder roles could not follow: {e}"
                ));
            }
            if inside && from != root {
                if let Err(e) = rename_reading(root, &rel_from, &rel_to, to.is_dir()) {
                    return Err(format!(
                        "renamed, but the highlights and reading positions could not follow: {e}"
                    ));
                }
            }
            Ok((renamed.changes, steps))
        },
        |(changes, steps)| {
            (
                kind,
                format!(
                    "{kind}: {rel_from} -> {rel_to}{}{}",
                    links_suffix(changes.len()),
                    match follow::step_trailers(steps) {
                        lines if lines.is_empty() => lines,
                        lines => format!("\n{lines}"),
                    }
                ),
            )
        },
    );
    let done = done.map(|done| Done {
        value: done.value.0,
        operation: done.operation,
    });
    match (done, unlinked) {
        (done, None) => done,
        (Ok(_), Some(unlinked)) => Err(unlinked),
        (Err(e), Some(unlinked)) => Err(format!("{unlinked}; {e}")),
    }
}

/// Moves the highlights and reading positions of the EPUB and PDF documents at `from`, or below the
/// folder `from`, to `to` (#1651). The app keys a document of the vault by the name of the vault
/// folder and its path in it; a document of a further root nested in the vault is keyed by that
/// root and stays as it is. The files are in `.nixe/`, so the commit of the rename holds them and
/// its undo moves them back.
fn rename_reading(root: &Path, from: &str, to: &str, folder: bool) -> Result<(), String> {
    let Some(name) = root.file_name().and_then(|n| n.to_str()) else {
        return Ok(());
    };
    crate::highlights::rename(root, name, from, to, folder)?;
    crate::reading::rename(root, name, from, to, folder)?;
    Ok(())
}

/// The error of [`rename_role_folder`] when the target folder exists already; the app then offers
/// to map the role to it without a rename.
pub const TARGET_EXISTS: &str = "target-exists";

/// Changes the folder of the role `role` to `to` (vault-relative) by renaming the folder, with
/// the existing [`rename`]: the roles below it and the links follow, and in a Git vault it is one
/// operation. `from` is the folder to rename; without it the folder the role points to now (the
/// JSON editor has changed the role already, so it passes the old one). Refused, with nothing
/// changed, when `to` exists already (error `target-exists: <to>`) or `from` is missing.
pub fn rename_role_folder(
    root: &Path,
    role: &str,
    to: &str,
    from: Option<&str>,
    fallback: Option<&Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<relink::Change>, String> {
    let clean = |p: &str| p.trim().trim_matches('/').to_owned();
    let to = clean(to);
    let safe = |p: &str| {
        !p.is_empty()
            && !p.starts_with(".nixe")
            && p.split('/').all(|c| !c.is_empty() && c != "." && c != "..")
            && !p.contains('\\')
            && !p.contains(':')
    };
    if !safe(&to) {
        return Err(format!("`{to}` is not a folder of the vault"));
    }
    let from = match from {
        Some(f) => clean(f),
        None => config::Config::load(root)
            .role_folder(role)
            .ok_or_else(|| format!("the role `{role}` has no folder"))?,
    };
    if !safe(&from) || !root.join(&from).is_dir() {
        return Err(format!("the folder `{from}` does not exist"));
    }
    if from == to {
        return Ok(Vec::new());
    }
    if root.join(&to).exists() && !from.eq_ignore_ascii_case(&to) {
        return Err(format!("{TARGET_EXISTS}: {to}"));
    }
    rename(
        root,
        &root.join(&from),
        &root.join(&to),
        fallback,
        referrers,
    )
}

#[cfg(test)]
mod tests;
