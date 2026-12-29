//! Writes the notes of a review finish all or none, and commits them (#1593).

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use git2::{Repository, Signature};

use super::{e, Action};
use crate::write::{create_parents_in_root, resolve_in_root, write_temp};

/// What a finish did with the notes it wrote.
pub(super) struct Applied {
    /// The commit and the index of the repository, unsaved: the caller writes it once the commit
    /// stands. `None` when the notes change nothing in the tree of HEAD.
    pub commit: Option<(git2::Oid, git2::Index)>,
    /// Written notes of Git LFS that the commit leaves out (#1854).
    pub left_out: Vec<String>,
}

/// Writes the notes of `actions` and commits them on HEAD. A failure up to the commit puts every
/// note back; the error then says whether that worked.
pub(super) fn apply_and_commit(
    repo: &Repository,
    root: &Path,
    actions: &[(String, Action)],
    sig: &Signature,
    message: &str,
) -> Result<Applied, String> {
    let mut writes = NoteWrites::default();
    let result = (|| {
        writes.prepare(root, actions)?;
        writes.replace_all()?;
        commit(repo, actions, sig, message)
    })();
    result.map_err(|err| match writes.roll_back() {
        Ok(()) => format!("{err}; no note was changed"),
        Err(lost) => format!("{err}; {lost}"),
    })
}

/// Commits the notes of `actions` as they are in the vault on top of HEAD; an unchanged tree makes
/// no commit.
fn commit(
    repo: &Repository,
    actions: &[(String, Action)],
    sig: &Signature,
    message: &str,
) -> Result<Applied, String> {
    let head = repo.head().map_err(e)?.peel_to_commit().map_err(e)?;
    let mut left_out = Vec::new();
    let mut index = repo.index().map_err(e)?;
    index.read_tree(&head.tree().map_err(e)?).map_err(e)?;
    for (path, action) in actions {
        match action {
            // The raw content of an LFS file stays out of the commit (#1854).
            Action::Write(_) if crate::git::lfs::stores_raw(repo, Path::new(path)) => {
                left_out.push(path.clone());
            }
            Action::Write(_) => index.add_path(Path::new(path)).map_err(e)?,
            Action::Delete => index.remove_path(Path::new(path)).map_err(e)?,
        }
    }
    let tree = repo.find_tree(index.write_tree().map_err(e)?).map_err(e)?;
    if tree.id() == head.tree_id() {
        return Ok(Applied {
            commit: None,
            left_out,
        });
    }
    let oid = repo
        .commit(Some("HEAD"), sig, sig, message, &tree, &[&head])
        .map_err(e)?;
    Ok(Applied {
        commit: Some((oid, index)),
        left_out,
    })
}

/// The bytes and permissions of a note before the finish; `None` when there was no file.
type Before = Option<(Vec<u8>, fs::Permissions)>;

/// One note the finish changes.
struct NoteWrite {
    abs: PathBuf,
    /// The temp file with the new text; `None` for a deletion.
    tmp: Option<PathBuf>,
    before: Before,
}

/// The notes of a finish, changed all or none: every new text goes to a temp file next to its
/// note first, then each replaces its note by a rename; until the commit stands, `roll_back`
/// puts the notes back as they were.
#[derive(Default)]
struct NoteWrites {
    notes: Vec<NoteWrite>,
    /// How many of `notes` are replaced (or deleted) already.
    replaced: usize,
    /// Folders made for new notes, outermost first.
    dirs: Vec<PathBuf>,
}

impl NoteWrites {
    /// Reads what every note holds now and writes the new texts to temp files. No note changes.
    /// A path that a link leads out of the vault is an error.
    fn prepare(&mut self, root: &Path, actions: &[(String, Action)]) -> Result<(), String> {
        for (path, action) in actions {
            let abs =
                resolve_in_root(root, &root.join(path)).map_err(|err| format!("{path}: {err}"))?;
            let before = match fs::read(&abs) {
                Ok(bytes) => {
                    let meta = fs::metadata(&abs).map_err(|err| format!("{path}: {err}"))?;
                    Some((bytes, meta.permissions()))
                }
                Err(err) if err.kind() == ErrorKind::NotFound => None,
                Err(err) => return Err(format!("{path}: {err}")),
            };
            let tmp = match action {
                Action::Write(text) => {
                    if let Some(parent) = abs.parent() {
                        let mut missing = Vec::new();
                        let mut dir = Some(parent);
                        while let Some(d) = dir.filter(|d| !d.exists()) {
                            missing.push(d.to_path_buf());
                            dir = d.parent();
                        }
                        self.dirs.extend(missing.into_iter().rev());
                        create_parents_in_root(root, &root.join(path))
                            .map_err(|err| format!("{path}: {err}"))?;
                    }
                    let tmp = write_temp(&abs, text.as_bytes())
                        .map_err(|err| format!("{path}: {err}"))?;
                    Some(tmp)
                }
                Action::Delete => None,
            };
            self.notes.push(NoteWrite { abs, tmp, before });
        }
        Ok(())
    }

    /// Puts each new text in place of its note, or deletes the note.
    fn replace_all(&mut self) -> Result<(), String> {
        for note in &self.notes[self.replaced..] {
            match &note.tmp {
                Some(tmp) => fs::rename(tmp, &note.abs),
                None => fs::remove_file(&note.abs),
            }
            .map_err(|err| format!("{}: {err}", note.abs.display()))?;
            self.replaced += 1;
        }
        Ok(())
    }

    /// Gives every replaced note its old bytes back, removes the notes that were new, the temp
    /// files and the folders made for them. `Err` names the notes that could not be put back.
    fn roll_back(&self) -> Result<(), String> {
        let mut lost = Vec::new();
        for (i, note) in self.notes.iter().enumerate() {
            if i >= self.replaced {
                if let Some(tmp) = &note.tmp {
                    let _ = fs::remove_file(tmp);
                }
                continue;
            }
            let restored = match &note.before {
                Some((bytes, perms)) => write_temp(&note.abs, bytes).and_then(|tmp| {
                    fs::rename(&tmp, &note.abs).inspect_err(|_| {
                        let _ = fs::remove_file(&tmp);
                    })?;
                    fs::set_permissions(&note.abs, perms.clone())
                }),
                None => match fs::remove_file(&note.abs) {
                    Err(err) if err.kind() != ErrorKind::NotFound => Err(err),
                    _ => Ok(()),
                },
            };
            if let Err(err) = restored {
                lost.push(format!("{}: {err}", note.abs.display()));
            }
        }
        for dir in self.dirs.iter().rev() {
            // Fails, as wanted, on a folder that holds anything else.
            let _ = fs::remove_dir(dir);
        }
        if lost.is_empty() {
            Ok(())
        } else {
            Err(format!("could not put back: {}", lost.join(", ")))
        }
    }
}
