//! Saved searches (#1221): the named queries of the Search view in `.nixe/searches.json` of the
//! vault. The frontend reads and builds the JSON; this module only moves the text.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// File name of the saved searches inside `.nixe/`.
const SEARCHES_FILE: &str = "searches.json";
/// Upper bound of the file, read and written.
const MAX_BYTES: usize = 1024 * 1024;

fn file_of(root: &Path) -> PathBuf {
    root.join(".nixe").join(SEARCHES_FILE)
}

/// `open` when `expected`, the vault the frontend means, is that vault. The two differ for a moment
/// while another vault opens; a save must then not reach the new one.
pub fn same_vault(open: PathBuf, expected: &Path) -> Result<PathBuf, String> {
    match dunce::canonicalize(expected) {
        Ok(root) if root == open => Ok(open),
        _ => Err("another vault was opened".into()),
    }
}

/// `.nixe/searches.json` of the vault; `None` when it has none.
pub fn read(root: &Path) -> Result<Option<String>, String> {
    let path = file_of(root);
    let file = match fs::File::open(&path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let mut text = String::new();
    file.take(MAX_BYTES as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    if text.len() > MAX_BYTES {
        return Err("saved searches too large".into());
    }
    Ok(Some(text))
}

/// Atomically replaces `.nixe/searches.json` (`.nixe/` is created when missing); refuses text that
/// is no JSON object, so a bug in the frontend cannot wipe the searches.
pub fn write(root: &Path, content: &str) -> Result<(), String> {
    if content.len() > MAX_BYTES {
        return Err("saved searches too large".into());
    }
    match serde_json::from_str::<serde_json::Value>(content) {
        Ok(v) if v.is_object() => {}
        _ => return Err("saved searches must be a JSON object".into()),
    }
    let target = file_of(root);
    let dir = target.parent().ok_or("no folder")?;
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let tmp = dir.join(format!(".{SEARCHES_FILE}.nixe-tmp"));
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&tmp, &target)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {e}", target.display())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn tmp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-searches-{name}-"))
    }

    #[test]
    fn a_missing_file_reads_as_none() {
        assert_eq!(read(&tmp("missing")), Ok(None));
    }

    #[test]
    fn writes_into_nixe_creates_it_and_leaves_no_temp_file() {
        let root = tmp("write");
        let text = "{\n  \"searches\": []\n}\n";
        write(&root, text).unwrap();
        write(&root, text).unwrap();
        assert_eq!(read(&root).unwrap().as_deref(), Some(text));
        let names: Vec<_> = fs::read_dir(root.join(".nixe"))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, [SEARCHES_FILE]);
    }

    #[test]
    fn refuses_text_that_is_no_object_and_keeps_the_file() {
        let root = tmp("refuse");
        write(&root, r#"{"searches":[]}"#).unwrap();
        let big = format!("{{\"a\":\"{}\"}}", "x".repeat(MAX_BYTES));
        for bad in ["", "[1]", "null", "not json", &big] {
            assert!(write(&root, bad).is_err());
        }
        assert_eq!(read(&root).unwrap().as_deref(), Some(r#"{"searches":[]}"#));
    }

    #[test]
    fn a_file_that_is_no_text_or_too_large_is_an_error() {
        let root = tmp("unreadable");
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(file_of(&root), [0xff, 0xfe]).unwrap();
        assert!(read(&root).is_err());
        fs::write(file_of(&root), "x".repeat(MAX_BYTES + 1)).unwrap();
        assert!(read(&root).is_err());
    }

    #[test]
    fn a_failed_write_leaves_no_temp_file() {
        let root = tmp("failed");
        fs::create_dir_all(file_of(&root).join("sub")).unwrap();
        assert!(write(&root, "{}").is_err());
        assert!(!root
            .join(".nixe")
            .join(format!(".{SEARCHES_FILE}.nixe-tmp"))
            .exists());
    }

    #[test]
    fn only_the_vault_that_is_open_is_accepted() {
        let (a, b) = (tmp("a"), tmp("b"));
        let open = dunce::canonicalize(&*a).unwrap();
        assert_eq!(same_vault(open.clone(), &a), Ok(open.clone()));
        assert!(same_vault(open.clone(), &b).is_err());
        assert!(same_vault(open, &b.join("gone")).is_err());
    }
}
