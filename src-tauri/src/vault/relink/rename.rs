//! Writing the rewritten links of a move, and the rename that does both.

use std::fs;
use std::path::Path;

use super::{link_format, moves_of, plan, relative_to, Change, LinkFormat, Move, Rewrite};
use crate::write::{self, Again, Rewritten};

/// The links a move rewrites, with what is needed to compute a note again.
pub(crate) struct Relinking {
    pub files: Vec<String>,
    pub moves: Vec<Move>,
    pub format: LinkFormat,
    pub rewrites: Vec<Rewrite>,
}

impl Relinking {
    /// Reads the notes that the moves of `moves` change. `referrers` names the notes that link to
    /// the given files (the index); `None` means it cannot tell and every note is checked.
    pub(crate) fn plan(
        root: &Path,
        files: Vec<String>,
        moves: Vec<Move>,
        referrers: impl Fn(&[String]) -> Option<Vec<String>>,
    ) -> Self {
        let targets: Vec<String> = moves.iter().map(|m| m.from.clone()).collect();
        let candidates = if targets.is_empty() {
            Vec::new()
        } else {
            referrers(&targets).unwrap_or_else(|| files.clone())
        };
        let format = link_format(root);
        let rewrites = plan(&files, &moves, format, &candidates, |path| {
            String::from_utf8(fs::read(root.join(path)).ok()?).ok()
        });
        Self {
            files,
            moves,
            format,
            rewrites,
        }
    }

    /// Writes the rewritten notes, after the files have moved. A note that changed meanwhile is
    /// computed again, once. Returns the notes written and, for every other one, why not.
    pub(crate) fn write(self, root: &Path) -> (Vec<Change>, Vec<String>) {
        let mut changes = Vec::new();
        let mut failed = Vec::new();
        for r in self.rewrites {
            let mut links = r.links;
            let again = |now: &str| {
                let read = |p: &str| (p == r.from).then(|| now.to_string());
                let only = std::slice::from_ref(&r.from);
                match plan(&self.files, &self.moves, self.format, only, read).pop() {
                    Some(next) => {
                        links = next.links;
                        Again::Write(next.content)
                    }
                    None => Again::Keep,
                }
            };
            let abs = root.join(&r.to);
            match write::rewrite_text_file(root, &abs, Some(&r.read), &r.content, again) {
                Ok(Rewritten::Written) => changes.push(Change { path: r.to, links }),
                Ok(Rewritten::Kept) => {}
                Ok(Rewritten::Skipped) => failed.push(write::skipped(&r.to)),
                Err(e) => failed.push(e),
            }
        }
        (changes, failed)
    }
}

pub(super) fn plan_renaming(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Relinking {
    let (files, moves) = match (relative_to(root, from), relative_to(root, to)) {
        (Some(from), Some(to)) => {
            let files = crate::vault::list_vault_files(root);
            let moves = moves_of(&files, &from, &to);
            (files, moves)
        }
        _ => (Vec::new(), Vec::new()),
    };
    Relinking::plan(root, files, moves, referrers)
}

/// A rename that happened: the notes whose links were rewritten, and the message for those that
/// were not.
pub(crate) struct Renamed {
    pub changes: Vec<Change>,
    pub unlinked: Option<String>,
}

pub(super) fn finish_rename(
    root: &Path,
    from: &Path,
    to: &Path,
    planned: Relinking,
) -> Result<Renamed, String> {
    crate::fileops::rename_path(root, from, to)?;
    let (changes, failed) = planned.write(root);
    let unlinked = (!failed.is_empty()).then(|| {
        format!(
            "renamed, but links could not be updated: {}",
            failed.join("; ")
        )
    });
    Ok(Renamed { changes, unlinked })
}

/// [`rename_with_links`] that tells a failed rename (`Err`) from links that stayed.
pub(crate) fn rename_relinking(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Renamed, String> {
    let planned = plan_renaming(root, from, to, referrers);
    finish_rename(root, from, to, planned)
}

/// Renames `from` to `to` and rewrites the links to it, in one go: the notes are read before
/// the rename and written right after it. Nothing is written when the rename fails.
pub fn rename_with_links(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    let done = rename_relinking(root, from, to, referrers)?;
    done.unlinked.map_or(Ok(done.changes), Err)
}
