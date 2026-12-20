//! `_nixe/manifest.json`: the files one site export wrote. The next export into the same folder
//! removes the files of the old manifest that it does not write again (a note set to
//! `publish: false`, excluded, deleted or renamed) and nothing else: a file the manifest does not
//! name is never touched, and an output folder without a manifest loses nothing.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

/// Path of the manifest inside the output, `/`-separated.
pub(super) const MANIFEST: &str = "_nixe/manifest.json";
const VERSION: u64 = 1;

/// Removes the stale files of the last export (`remove_stale`), then writes the manifest naming
/// `written`. A manifest that cannot be used removes nothing and adds a warning. Returns the number
/// of files removed.
pub(super) fn replace(
    out: &Path,
    written: &BTreeSet<String>,
    warnings: &mut Vec<String>,
) -> Result<usize, String> {
    let removed = match read(out) {
        Ok(Some(old)) => remove_stale(out, &old, written),
        Ok(None) => 0,
        Err(warning) => {
            warnings.push(warning);
            0
        }
    };
    write(out, written)?;
    Ok(removed)
}

/// The files the manifest of an earlier export names. `Ok(None)` when there is none; `Err` names
/// why an existing one cannot be used (the caller then removes nothing).
fn read(out: &Path) -> Result<Option<BTreeSet<String>>, String> {
    let path = out.join(MANIFEST);
    let text = match fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{MANIFEST}: {e}, nothing removed")),
    };
    let invalid = || format!("{MANIFEST}: not a manifest of this version, nothing removed");
    let value: Value = serde_json::from_str(&text).map_err(|_| invalid())?;
    if value.get("version").and_then(Value::as_u64) != Some(VERSION) {
        return Err(invalid());
    }
    let files = value
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(invalid)?;
    files
        .iter()
        .map(|f| f.as_str().map(str::to_string).ok_or_else(invalid))
        .collect::<Result<_, _>>()
        .map(Some)
}

/// Writes the manifest naming `files`.
fn write(out: &Path, files: &BTreeSet<String>) -> Result<(), String> {
    let json = serde_json::json!({ "version": VERSION, "files": files });
    let text = serde_json::to_string_pretty(&json).map_err(|e| e.to_string())? + "\n";
    super::write(out, &out.join(MANIFEST), text.as_bytes())
}

/// Removes every file of `old` that `new` does not name, then the folders that removal left empty,
/// up to `out`. Skips a path that is not a plain relative path, one that leads through a symbolic
/// link, and anything that is not a regular file. Returns the number of files removed.
fn remove_stale(out: &Path, old: &BTreeSet<String>, new: &BTreeSet<String>) -> usize {
    let mut removed = 0;
    for rel in old.difference(new) {
        let Some(path) = inside(out, rel) else {
            continue;
        };
        let is_file = fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_file());
        if !is_file || fs::remove_file(&path).is_err() {
            continue;
        }
        removed += 1;
        let mut dir = path.parent();
        while let Some(d) = dir.filter(|d| *d != out) {
            if fs::remove_dir(d).is_err() {
                break;
            }
            dir = d.parent();
        }
    }
    removed
}

/// `out` joined with `rel` when `rel` is a plain relative path (no `.`, `..`, root, and on Windows
/// no drive or backslash) whose folders below `out` are real folders, not symbolic links; else none.
/// Elsewhere `:` and `\` are ordinary characters of a file name (`Re: plan.html`).
fn inside(out: &Path, rel: &str) -> Option<PathBuf> {
    let unsafe_chars: &[char] = if cfg!(windows) {
        &['\\', ':', '\0']
    } else {
        &['\0']
    };
    if rel == MANIFEST || rel.contains(unsafe_chars) {
        return None;
    }
    let parts: Vec<&str> = rel.split('/').collect();
    if parts
        .iter()
        .any(|p| p.is_empty() || *p == "." || *p == "..")
    {
        return None;
    }
    let mut path = out.to_path_buf();
    for (i, part) in parts.iter().enumerate() {
        path.push(part);
        let is_folder = i + 1 == parts.len()
            || fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_dir());
        if !is_folder {
            return None;
        }
    }
    Some(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_relative_paths_lie_inside() {
        let dir = crate::test_dir::TestDir::new("nixe-site-manifest-inside-");
        let out = dir.join("out");
        fs::create_dir_all(out.join("a")).unwrap();
        assert_eq!(inside(&out, "a/b.html"), Some(out.join("a").join("b.html")));
        assert_eq!(inside(&out, "b.html"), Some(out.join("b.html")));
        for bad in [
            "",
            "/etc/passwd",
            "../x.html",
            "a/../../x.html",
            "./x.html",
            "a//b.html",
            "missing/b.html",
            MANIFEST,
        ] {
            assert_eq!(inside(&out, bad), None, "{bad}");
        }
        for name in ["Re: plan.html", "a\\b.html", "C:x.html"] {
            let expected = (!cfg!(windows)).then(|| out.join(name));
            assert_eq!(inside(&out, name), expected, "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_path_through_a_symbolic_link_is_not_inside() {
        let dir = crate::test_dir::TestDir::new("nixe-site-manifest-link-");
        let (out, elsewhere) = (dir.join("out"), dir.join("elsewhere"));
        fs::create_dir_all(&out).unwrap();
        fs::create_dir_all(&elsewhere).unwrap();
        fs::write(elsewhere.join("keep.html"), "x").unwrap();
        std::os::unix::fs::symlink(&elsewhere, out.join("link")).unwrap();
        let old = BTreeSet::from(["link/keep.html".to_string()]);
        assert_eq!(remove_stale(&out, &old, &BTreeSet::new()), 0);
        assert!(elsewhere.join("keep.html").is_file());
    }

    #[test]
    fn a_broken_manifest_is_an_error_and_a_missing_one_is_none() {
        let dir = crate::test_dir::TestDir::new("nixe-site-manifest-read-");
        let out = dir.join("out");
        assert_eq!(read(&out), Ok(None));
        fs::create_dir_all(out.join("_nixe")).unwrap();
        for text in [
            "not json",
            r#"{"files": ["a.html"]}"#,
            r#"{"version": 2, "files": ["a.html"]}"#,
            r#"{"version": 1, "files": [1]}"#,
        ] {
            fs::write(out.join(MANIFEST), text).unwrap();
            assert_eq!(
                read(&out),
                Err("_nixe/manifest.json: not a manifest of this version, nothing removed".into()),
                "{text}"
            );
        }
        fs::write(out.join(MANIFEST), r#"{"version": 1, "files": ["a.html"]}"#).unwrap();
        assert_eq!(read(&out), Ok(Some(BTreeSet::from(["a.html".to_string()]))));
    }
}
