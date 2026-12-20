//! Reading a binary document of the vault for the WebView (#486, #831): the WebView never opens
//! the file itself. The backend returns the bytes of a file that lies in a root of the open
//! workspace or in the vault; `read_epub` and `read_pdf` share this check.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

/// What a reader accepts: the extension (compared in any case), the name of the kind in the
/// "not a … file" error, the noun of the "… too large" error and the size limit in bytes.
pub struct Kind {
    pub extension: &'static str,
    pub name: &'static str,
    pub noun: &'static str,
    pub max_bytes: u64,
}

/// The bytes of `path`. The file must be a regular file with the extension of `kind` whose
/// canonical path (symlinks resolved, so a link cannot lead out) lies below one of `roots`, and
/// at most `kind.max_bytes` long, both by its metadata and while it is read.
pub fn read_in_roots(roots: &[PathBuf], path: &Path, kind: &Kind) -> Result<Vec<u8>, String> {
    let matches = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(kind.extension));
    if !matches {
        return Err(format!("not {} file: {}", kind.name, path.display()));
    }
    let real = dunce::canonicalize(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let inside = roots
        .iter()
        .filter_map(|r| dunce::canonicalize(r).ok())
        .any(|r| real.starts_with(r));
    if !inside {
        return Err(format!(
            "outside the open roots and the vault: {}. Use \"Add folder to workspace…\" to add its folder.",
            path.display()
        ));
    }
    // Windows does not open a folder as a file: name it before that.
    if real.is_dir() {
        return Err(format!("not a regular file: {}", path.display()));
    }
    let file = fs::File::open(&real).map_err(|e| format!("{}: {e}", path.display()))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("{}: {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("not a regular file: {}", path.display()));
    }
    let max = kind.max_bytes;
    let too_large = || {
        format!(
            "{} too large (limit {} MB): {}",
            kind.noun,
            max / 1024 / 1024,
            path.display()
        )
    };
    if meta.len() > max {
        return Err(too_large());
    }
    // The file may grow between the check and the read: never take more than the limit.
    read_at_most(file, meta.len(), max)
        .map_err(|e| format!("{}: {e}", path.display()))?
        .ok_or_else(too_large)
}

/// All bytes of `reader`, or `None` when it holds more than `max`; never reads past `max + 1`.
fn read_at_most(reader: impl Read, expected: u64, max: u64) -> std::io::Result<Option<Vec<u8>>> {
    let mut bytes = Vec::with_capacity(expected.min(max) as usize);
    reader.take(max + 1).read_to_end(&mut bytes)?;
    Ok((bytes.len() as u64 <= max).then_some(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn a_reader_that_grew_past_the_limit_is_refused() {
        // The metadata said 3 bytes; the file holds more by the time it is read.
        assert_eq!(
            read_at_most(Cursor::new(b"abc"), 3, 3).unwrap(),
            Some(b"abc".to_vec())
        );
        assert_eq!(read_at_most(Cursor::new(b"abcd"), 3, 3).unwrap(), None);
    }

    #[test]
    fn a_reader_past_the_limit_is_not_read_to_its_end() {
        let mut reader = Cursor::new(vec![0u8; 100]);
        assert_eq!(read_at_most(&mut reader, 0, 10).unwrap(), None);
        assert_eq!(reader.position(), 11);
    }
}
