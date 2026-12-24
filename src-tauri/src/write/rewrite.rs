//! Writes of a note that was read before (#1832).

use std::fs;
use std::path::Path;

use super::{write_checked, Expected};

/// `write_text_file` for a note that was read before: nothing is written unless the file still
/// holds `expected`, so a change made in between is not overwritten.
pub fn replace_text_file(
    root: &Path,
    path: &Path,
    expected: &str,
    content: &str,
) -> Result<(), String> {
    write_checked(root, path, content, Expected::Text(expected))
}

/// What became of a note that `rewrite_text_file` was to write.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rewritten {
    /// The new text is in the file.
    Written,
    /// The note changed meanwhile and needs no write any more.
    Kept,
    /// The note changed meanwhile and was left as it is.
    Skipped,
}

/// The second computation of a note that changed after it was read.
pub(crate) enum Again {
    Write(String),
    Keep,
    Skip,
}

/// The write of an operation over many notes: `content` was computed from the text `read`
/// (`None`: the note did not exist). A note that changed meanwhile is not overwritten: `again`
/// computes it once more from what it holds now.
pub(crate) fn rewrite_text_file(
    root: &Path,
    path: &Path,
    read: Option<&str>,
    content: &str,
    again: impl FnOnce(&str) -> Again,
) -> Result<Rewritten, String> {
    let written = match read {
        Some(read) => replace_text_file(root, path, read, content),
        None => write_checked(root, path, content, Expected::Absent),
    };
    let Err(error) = written else {
        return Ok(Rewritten::Written);
    };
    let Ok(now) = fs::read_to_string(path) else {
        return Err(error);
    };
    if read == Some(now.as_str()) {
        return Err(error);
    }
    match again(&now) {
        Again::Keep => Ok(Rewritten::Kept),
        Again::Skip => Ok(Rewritten::Skipped),
        Again::Write(next) => match replace_text_file(root, path, &now, &next) {
            Ok(()) => Ok(Rewritten::Written),
            Err(_) if fs::read_to_string(path).is_ok_and(|t| t != now) => Ok(Rewritten::Skipped),
            Err(error) => Err(error),
        },
    }
}

/// How a note that was skipped is named in the message of an operation.
pub(crate) fn skipped(path: &str) -> String {
    format!("{path}: changed meanwhile, skipped")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn a_note_that_appeared_meanwhile_is_computed_again() {
        let root = TestDir::new("nixe-write-rewrite-");
        let note = root.join("a.md");
        fs::write(&note, "theirs ").unwrap();
        let done = rewrite_text_file(&root, &note, None, "mine", |now| {
            Again::Write(format!("{now}mine"))
        });
        assert_eq!(done, Ok(Rewritten::Written));
        assert_eq!(fs::read_to_string(&note).unwrap(), "theirs mine");
    }
}
