//! What a write expects of the file it replaces, and the update of a note that others may save at
//! the same time.

use std::fs;
use std::path::Path;

/// How often [`update_text_file`] reads the note again because it changed before the write.
#[cfg(desktop)]
const UPDATE_TRIES: usize = 5;

const CHANGED: &str = "the note changed on disk; nothing was written";

/// What the file has to hold for a write to replace it.
pub(super) enum Expected<'a> {
    /// Whatever is there.
    Any,
    /// No file.
    #[cfg(desktop)]
    Absent,
    /// This text.
    Text(&'a str),
}

impl Expected<'_> {
    /// An error when the file at `target` is not what the write expects.
    pub(super) fn check(&self, target: &Path) -> std::io::Result<()> {
        let problem = match self {
            Expected::Any => return Ok(()),
            #[cfg(desktop)]
            Expected::Absent => match fs::symlink_metadata(target) {
                Ok(_) => CHANGED,
                Err(_) => return Ok(()),
            },
            Expected::Text(expected) => {
                let current = fs::read(target)?;
                if current == expected.as_bytes() {
                    return Ok(());
                }
                if std::str::from_utf8(&current).is_ok() {
                    CHANGED
                } else {
                    "the note is not valid UTF-8; writing it would damage it"
                }
            }
        };
        Err(std::io::Error::other(problem))
    }
}

/// Changes a note that others may save at the same time: `next` computes the new text from the
/// text of the file (empty when there is none), and it is written only while the file is still as
/// it was read. Else the note is read again, at most [`UPDATE_TRIES`] times in all; then nothing
/// is written and the error says that the note changed.
#[cfg(desktop)]
pub(crate) fn update_text_file(
    root: &Path,
    path: &Path,
    mut next: impl FnMut(String) -> String,
) -> Result<(), String> {
    let mut tries = 0;
    loop {
        tries += 1;
        let current = match fs::read_to_string(path) {
            Ok(text) => Some(text),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(format!("{}: {e}", path.display())),
        };
        let content = next(current.clone().unwrap_or_default());
        let expected = match &current {
            Some(text) => Expected::Text(text),
            None => Expected::Absent,
        };
        match super::write_checked(root, path, &content, expected) {
            Err(e) if tries < UPDATE_TRIES && changed_since(path, current.as_deref()) => {
                log::debug!("{e}; reading the note again");
            }
            result => return result,
        }
    }
}

/// Whether the file at `path` no longer is what was read (`None`: there was no file).
#[cfg(desktop)]
fn changed_since(path: &Path, read: Option<&str>) -> bool {
    match fs::read(path) {
        Ok(now) => read.map(str::as_bytes) != Some(now.as_slice()),
        Err(e) => e.kind() == std::io::ErrorKind::NotFound && read.is_some(),
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn an_update_creates_a_missing_note_and_keeps_one_created_in_between() {
        let root = TestDir::new("nixe-write-update-");
        let note = root.join("a.md");
        let mut reads = 0;
        update_text_file(&root, &note, |old| {
            reads += 1;
            if reads == 1 {
                fs::write(&note, "theirs ").unwrap();
            }
            old + "mine"
        })
        .unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "theirs mine");
        fs::remove_file(&note).unwrap();
        update_text_file(&root, &note, |old| old + "new").unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "new");
        assert_eq!(fs::read_dir(&*root).unwrap().count(), 1);
    }
}
