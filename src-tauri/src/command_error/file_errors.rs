//! The sentences of the file errors, a part of `CommandError::classify`.

use super::{CommandError, ErrorCode};

impl CommandError {
    /// The file errors of the modules that still return a sentence (`write`, `attachments`, the
    /// export, #334): a prefix of their own sentences, or the `std::io` text after the last
    /// `": "` (a path stands before it).
    pub(super) fn classify_file(lower: &str) -> Option<ErrorCode> {
        let starts = |prefixes: &[&str]| prefixes.iter().any(|p| lower.starts_with(p));
        if starts(&["outside the vault:", "not a path of the vault:"]) {
            return Some(ErrorCode::OutsideVault);
        }
        if starts(&["not allowed to write:"]) {
            return Some(ErrorCode::NoPermission);
        }
        if starts(&[
            "not a file name:",
            "not a file path:",
            "not a note file:",
            "invalid note name:",
        ]) || lower.ends_with(": not a path in the vault")
            || lower.ends_with(": not a note file (.md)")
        {
            return Some(ErrorCode::InvalidName);
        }
        let io = lower.rsplit(": ").next().unwrap_or(lower);
        let has = |words: &[&str]| words.iter().any(|w| io.contains(w));
        if has(&["permission denied", "(os error 13)", "access is denied"]) {
            Some(ErrorCode::NoPermission)
        } else if has(&[
            "no such file or directory",
            // `fileops`, when a module hands its error on as text (`vault::ops`).
            "no such file or folder",
            "(os error 2)",
            "cannot find the file",
            "cannot find the path",
        ]) {
            Some(ErrorCode::NotFound)
        } else {
            None
        }
    }

    /// The last resort for the file errors: an I/O error or a size limit that no other code
    /// claimed (a network error with an OS error text is `network`, so this runs after it).
    /// Only the sentence before the first `": "` or the text after the last one is read, where
    /// the modules put their own words; a path stands between them.
    pub(super) fn is_file_io(lower: &str) -> bool {
        let head = lower.split(": ").next().unwrap_or(lower);
        let tail = lower.rsplit(": ").next().unwrap_or(lower);
        tail.contains("(os error")
            || [head, tail].iter().any(|part| {
                part.starts_with("not a regular file")
                    || part.ends_with(" too large")
                    || *part == "too large"
                    || part.contains(" too large (limit ")
            })
    }
}
