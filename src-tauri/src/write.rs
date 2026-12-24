//! The write path of the editor (#68): atomic writes that stay inside the vault root.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Largest note the editor writes.
pub const MAX_BYTES: usize = 5 * 1024 * 1024;

/// The canonical path of `path` when it lies below `root`; the file itself may be new, its folder
/// must exist. Symlinks are resolved first, so a link cannot lead out of the root.
fn checked_target(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let root = dunce::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let name = path
        .file_name()
        .filter(|n| *n != "." && *n != "..")
        .ok_or_else(|| format!("not a file path: {}", path.display()))?;
    let parent = path
        .parent()
        .ok_or_else(|| format!("not a file path: {}", path.display()))?;
    let parent = dunce::canonicalize(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    if !parent.starts_with(&root) {
        return Err(format!("outside the vault: {}", path.display()));
    }
    let target = parent.join(name);
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if !meta.file_type().is_file() {
            return Err(format!("not a regular file: {}", path.display()));
        }
    }
    Ok(target)
}

const NOTE_EXTENSIONS: [&str; 5] = ["md", "markdown", "mdown", "mkd", "txt"];

/// Whether the extension of `path` is that of a note.
pub(crate) fn is_note(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| NOTE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// The root a write of `path` is checked against: the vault root when the note lies below it,
/// else the folder of the open note when `path` is in that folder. Only note files qualify.
pub fn write_root(
    vault: Option<&Path>,
    open: Option<&Path>,
    path: &Path,
) -> Result<PathBuf, String> {
    if !is_note(path) {
        return Err(format!("not a note file: {}", path.display()));
    }
    let parent = path
        .parent()
        .and_then(|p| dunce::canonicalize(p).ok())
        .ok_or_else(|| format!("not a file path: {}", path.display()))?;
    if let Some(vault) = vault.filter(|v| parent.starts_with(v)) {
        return Ok(vault.to_path_buf());
    }
    if let Some(dir) = open.and_then(Path::parent).filter(|d| parent == *d) {
        return Ok(dir.to_path_buf());
    }
    Err(format!("not allowed to write: {}", path.display()))
}

/// The extension of a base file, which the base tab writes as YAML (#668).
const BASE_EXTENSION: &str = "base";

/// `write_root` of the write commands of the app: a note as there, and also a `.base` file, but only
/// below the vault root; a base next to a loose note is not written.
pub fn editor_write_root(
    vault: Option<&Path>,
    open: Option<&Path>,
    path: &Path,
) -> Result<PathBuf, String> {
    let is_base = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(BASE_EXTENSION));
    if !is_base {
        return write_root(vault, open, path);
    }
    let parent = path
        .parent()
        .and_then(|p| dunce::canonicalize(p).ok())
        .ok_or_else(|| format!("not a file path: {}", path.display()))?;
    match vault.filter(|v| parent.starts_with(v)) {
        Some(vault) => Ok(vault.to_path_buf()),
        None => Err(format!("not allowed to write: {}", path.display())),
    }
}

/// Writes `content` through a temp file in the same folder and renames it over `path`, so a
/// crash leaves either the old or the new note, never half of one.
pub fn write_text_file(root: &Path, path: &Path, content: &str) -> Result<(), String> {
    write_checked(root, path, content, Expected::Any)
}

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

/// How often [`update_text_file`] reads the note again because it changed before the write.
#[cfg(desktop)]
const UPDATE_TRIES: usize = 5;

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
        match write_checked(root, path, &content, expected) {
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

/// What the file has to hold for a write to replace it.
enum Expected<'a> {
    /// Whatever is there.
    Any,
    /// No file.
    #[cfg(desktop)]
    Absent,
    /// This text.
    Text(&'a str),
}

const CHANGED: &str = "the note changed on disk; nothing was written";

fn write_checked(
    root: &Path,
    path: &Path,
    content: &str,
    expected: Expected,
) -> Result<(), String> {
    if content.len() > MAX_BYTES {
        return Err(format!("note too large: {}", path.display()));
    }
    let target = checked_target(root, path)?;
    let tmp =
        write_temp(&target, content.as_bytes()).map_err(|e| format!("{}: {e}", path.display()))?;
    let result = (|| {
        // As late as possible: right before the new text replaces the file.
        match expected {
            Expected::Any => {}
            #[cfg(desktop)]
            Expected::Absent => {
                if fs::symlink_metadata(&target).is_ok() {
                    return Err(std::io::Error::other(CHANGED));
                }
            }
            Expected::Text(expected) => {
                let current = fs::read(&target)?;
                if current != expected.as_bytes() {
                    return Err(std::io::Error::other(
                        if std::str::from_utf8(&current).is_ok() {
                            CHANGED
                        } else {
                            "the note is not valid UTF-8; writing it would damage it"
                        },
                    ));
                }
            }
        }
        fs::rename(&tmp, &target)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {e}", path.display())
    })
}

/// Longest part of the target's name a temp file repeats, so the temp name stays below the limit
/// of the file system.
const TEMP_STEM_BYTES: usize = 200;

/// Creates a temp file next to `target` under a name that does not exist yet. `create_new` never
/// opens what is already there, so a symlink planted in a shared vault is not written through.
fn create_temp(target: &Path) -> std::io::Result<(PathBuf, fs::File)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut end = name.len().min(TEMP_STEM_BYTES);
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    let mut taken = None;
    for _ in 0..100 {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let tmp = target.with_file_name(format!(
            ".{}.{}-{n}.nixe-tmp",
            &name[..end],
            std::process::id()
        ));
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(file) => return Ok((tmp, file)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => taken = Some(e),
            Err(e) => return Err(e),
        }
    }
    Err(taken.unwrap_or_else(|| std::io::ErrorKind::AlreadyExists.into()))
}

/// Writes `content` to a new temp file next to `target` (`.<name>.<unique>.nixe-tmp`), synced to
/// disk and with the permissions of `target` when it exists. The caller renames it over `target`,
/// which replaces the file in one step, or removes it. On an error no temp file is left.
pub(crate) fn write_temp(target: &Path, content: &[u8]) -> std::io::Result<PathBuf> {
    let (tmp, mut file) = create_temp(target)?;
    let result = (|| {
        file.write_all(content)?;
        file.sync_all()?;
        if let Ok(meta) = fs::metadata(target) {
            let _ = fs::set_permissions(&tmp, meta.permissions());
        }
        Ok(())
    })();
    match result {
        Ok(()) => Ok(tmp),
        Err(err) => {
            let _ = fs::remove_file(&tmp);
            Err(err)
        }
    }
}

/// Replaces `target` with `content` in one step: [`write_temp`], then a rename. A symlink at
/// `target` is replaced by the file, not followed.
pub(crate) fn write_atomic(target: &Path, content: &[u8]) -> std::io::Result<()> {
    let tmp = write_temp(target, content)?;
    fs::rename(&tmp, target).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

/// [`write_atomic`] for a file at `path` inside `root` (a vault, a worktree, an export folder),
/// whose content another person may have prepared: the missing folders are created, a folder link
/// that leads out of `root` is refused, and a link at the file itself is replaced, not followed.
pub(crate) fn write_in_root(root: &Path, path: &Path, content: &[u8]) -> std::io::Result<()> {
    write_atomic(&create_parents_in_root(root, path)?, content)
}

/// The path to write for `path` inside `root`, with its folders created; an error when a folder
/// of it resolves to a place outside `root`.
pub(crate) fn create_parents_in_root(root: &Path, path: &Path) -> std::io::Result<PathBuf> {
    use std::path::Component;

    let outside = || {
        std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            format!("outside {}: {}", root.display(), path.display()),
        )
    };
    let relative = path.strip_prefix(root).map_err(|_| outside())?;
    let mut parts: Vec<_> = relative.components().collect();
    let name = match parts.pop() {
        Some(Component::Normal(name)) => name,
        _ => return Err(outside()),
    };
    let real_root = dunce::canonicalize(root)?;
    let mut dir = real_root.clone();
    for part in parts {
        let Component::Normal(part) = part else {
            return Err(outside());
        };
        dir.push(part);
        match fs::symlink_metadata(&dir) {
            Ok(meta) if meta.file_type().is_symlink() => {
                dir = dunce::canonicalize(&dir)?;
                if !dir.starts_with(&real_root) {
                    return Err(outside());
                }
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => fs::create_dir(&dir)?,
            Err(e) => return Err(e),
        }
    }
    Ok(dir.join(name))
}

#[cfg(all(test, unix))]
mod planted_link_tests;
#[cfg(all(test, unix))]
mod symlink_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn tmp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-write-{name}-"))
    }

    fn leftovers(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".nixe-tmp"))
            .collect()
    }

    #[test]
    fn write_root_allows_the_vault_and_the_open_notes_folder_only() {
        let base = tmp("wroot");
        let vault = dunce::canonicalize(&base).unwrap().join("vault");
        let loose = dunce::canonicalize(&base).unwrap().join("loose");
        let elsewhere = dunce::canonicalize(&base).unwrap().join("else");
        for d in [&vault, &loose, &elsewhere] {
            fs::create_dir_all(d).unwrap();
        }
        let open = loose.join("a.md");
        let root = |p: &Path| write_root(Some(&vault), Some(&open), p);
        assert_eq!(root(&vault.join("n.md")).unwrap(), vault);
        assert_eq!(root(&loose.join("b.md")).unwrap(), loose);
        assert!(root(&elsewhere.join("n.md")).is_err());
        assert!(write_root(None, None, &vault.join("n.md")).is_err());
    }

    #[test]
    fn write_root_refuses_files_that_are_not_notes() {
        let guard = tmp("wext");
        let base = dunce::canonicalize(&guard).unwrap();
        assert!(write_root(Some(&base), None, &base.join(".zshrc")).is_err());
        assert!(write_root(Some(&base), None, &base.join("x.sh")).is_err());
        assert!(write_root(Some(&base), None, &base.join("X.MD")).is_ok());
    }

    #[test]
    fn a_base_file_is_written_by_the_app_only_inside_the_vault() {
        let guard = tmp("wbase");
        let base = dunce::canonicalize(&guard).unwrap();
        let vault = base.join("vault");
        let loose = base.join("loose");
        for d in [&vault, &loose, &vault.join("sub")] {
            fs::create_dir_all(d).unwrap();
        }
        let open = loose.join("a.md");
        let root = |p: &Path| editor_write_root(Some(&vault), Some(&open), p);
        assert_eq!(root(&vault.join("Books.base")).unwrap(), vault);
        assert_eq!(root(&vault.join("sub").join("B.BASE")).unwrap(), vault);
        // Not next to a loose note, not without a vault, not outside it.
        assert!(root(&loose.join("Books.base")).is_err());
        assert!(editor_write_root(None, Some(&open), &loose.join("Books.base")).is_err());
        assert!(root(&base.join("Books.base")).is_err());
        // The notes keep their rules; nothing else is widened.
        assert_eq!(root(&loose.join("b.md")).unwrap(), loose);
        assert!(root(&vault.join("x.sh")).is_err());
        assert!(root(&vault.join("x.yaml")).is_err());
        assert!(root(&vault.join("base")).is_err());
    }

    #[test]
    fn the_other_writers_still_refuse_a_base_file() {
        let guard = tmp("wbase-other");
        let vault = dunce::canonicalize(&guard).unwrap();
        assert!(write_root(Some(&vault), None, &vault.join("Books.base")).is_err());
    }

    #[test]
    fn a_base_file_is_replaced_only_while_it_holds_the_expected_yaml() {
        let root = tmp("base-replace");
        let file = root.join("Books.base");
        fs::write(&file, "views: []\n").unwrap();
        replace_text_file(&root, &file, "views: []\n", "views: [\n").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "views: [\n");
        let error = replace_text_file(&root, &file, "views: []\n", "mine").unwrap_err();
        assert!(error.contains("changed on disk"), "{error}");
        assert_eq!(fs::read_to_string(&file).unwrap(), "views: [\n");
    }

    #[test]
    fn replaces_the_content_and_leaves_no_temp_file() {
        let root = tmp("replace");
        let note = root.join("a.md");
        fs::write(&note, "old").unwrap();
        write_text_file(&root, &note, "new ü\n").unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "new ü\n");
        assert!(leftovers(&root).is_empty());
    }

    #[test]
    fn replaces_a_note_only_while_it_holds_the_expected_text() {
        let root = tmp("expected");
        let note = root.join("a.md");
        fs::write(&note, "old").unwrap();
        replace_text_file(&root, &note, "old", "new").unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "new");

        let error = replace_text_file(&root, &note, "old", "mine").unwrap_err();
        assert!(error.contains("changed on disk"), "{error}");
        assert_eq!(fs::read_to_string(&note).unwrap(), "new");
        assert!(leftovers(&root).is_empty());
    }

    #[cfg(desktop)]
    #[test]
    fn an_update_creates_a_missing_note_and_keeps_one_created_in_between() {
        let root = tmp("update-missing");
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
        assert_eq!(leftovers(&root), Vec::<String>::new());
    }

    #[test]
    fn replacing_refuses_a_missing_note_and_one_that_is_not_utf8() {
        let root = tmp("expected-bad");
        let gone = root.join("gone.md");
        assert!(replace_text_file(&root, &gone, "", "new").is_err());
        assert!(!gone.exists());

        let latin = root.join("latin.md");
        fs::write(&latin, b"caf\xe9").unwrap();
        let error = replace_text_file(&root, &latin, "caf\u{fffd}", "new").unwrap_err();
        assert!(error.contains("UTF-8"), "{error}");
        assert_eq!(fs::read(&latin).unwrap(), b"caf\xe9");
        assert!(leftovers(&root).is_empty());
    }

    #[test]
    fn creates_a_new_note_in_a_subfolder() {
        let root = tmp("create");
        fs::create_dir_all(root.join("sub")).unwrap();
        let note = root.join("sub").join("b.md");
        write_text_file(&root, &note, "hi").unwrap();
        assert_eq!(fs::read_to_string(note).unwrap(), "hi");
    }

    #[test]
    fn refuses_paths_outside_the_root() {
        let root = tmp("outside-root");
        let other = tmp("outside-other");
        let victim = other.join("x.md");
        fs::write(&victim, "keep").unwrap();
        assert!(write_text_file(&root, &victim, "changed").is_err());
        let sneaky = root
            .join("..")
            .join(other.file_name().unwrap())
            .join("x.md");
        assert!(write_text_file(&root, &sneaky, "changed").is_err());
        assert_eq!(fs::read_to_string(victim).unwrap(), "keep");
    }

    #[test]
    fn refuses_a_sibling_folder_that_shares_the_root_prefix() {
        let base = tmp("prefix");
        let root = base.join("vault");
        let sibling = base.join("vault-evil");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        assert!(write_text_file(&root, &sibling.join("x.md"), "no").is_err());
        assert!(!sibling.join("x.md").exists());
    }

    #[test]
    fn refuses_a_missing_folder_and_a_missing_root() {
        let root = tmp("missing");
        assert!(write_text_file(&root, &root.join("nope").join("x.md"), "no").is_err());
        assert!(write_text_file(&root.join("gone"), &root.join("x.md"), "no").is_err());
    }

    #[test]
    fn refuses_a_directory_as_target() {
        let root = tmp("dir");
        fs::create_dir_all(root.join("d.md")).unwrap();
        assert!(write_text_file(&root, &root.join("d.md"), "no").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_that_lead_out_of_the_root() {
        let root = tmp("link-root");
        let other = tmp("link-other");
        fs::write(other.join("secret.md"), "secret").unwrap();
        std::os::unix::fs::symlink(other.join("secret.md"), root.join("l.md")).unwrap();
        std::os::unix::fs::symlink(&other, root.join("dir")).unwrap();
        assert!(write_text_file(&root, &root.join("l.md"), "x").is_err());
        assert!(write_text_file(&root, &root.join("dir").join("secret.md"), "x").is_err());
        assert_eq!(
            fs::read_to_string(other.join("secret.md")).unwrap(),
            "secret"
        );
    }

    #[test]
    fn enforces_the_size_limit() {
        let root = tmp("size");
        let note = root.join("big.md");
        assert!(write_text_file(&root, &note, &"x".repeat(MAX_BYTES + 1)).is_err());
        assert!(!note.exists());
        write_text_file(&root, &note, &"x".repeat(MAX_BYTES)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_rename_removes_the_temp_file() {
        use std::os::unix::fs::PermissionsExt;
        let root = tmp("fail");
        // A non-empty directory cannot be replaced by a file; checked_target rejects it first,
        // so provoke the failure through a read-only folder instead.
        let note = root.join("a.md");
        fs::write(&note, "old").unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o555)).unwrap();
        let result = write_text_file(&root, &note, "new");
        fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
        if result.is_err() {
            assert_eq!(fs::read_to_string(&note).unwrap(), "old");
        }
        assert!(leftovers(&root).is_empty());
    }

    #[test]
    fn a_long_name_is_written() {
        let root = tmp("long");
        let note = root.join(format!("{}.md", "ä".repeat(120)));
        write_atomic(&note, b"text").unwrap();
        assert_eq!(fs::read(&note).unwrap(), b"text");
        assert!(leftovers(&root).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_temp_file_holds_the_text_and_takes_the_permissions_of_its_note() {
        use std::os::unix::fs::PermissionsExt;
        let root = tmp("temp");
        let note = root.join("a.md");
        fs::write(&note, "old").unwrap();
        fs::set_permissions(&note, fs::Permissions::from_mode(0o600)).unwrap();
        let temp = write_temp(&note, b"new").unwrap();
        let name = temp.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(temp.parent(), note.parent());
        assert!(name.starts_with(".a.md.") && name.ends_with(".nixe-tmp"));
        assert_ne!(
            temp,
            write_temp(&note, b"other").unwrap(),
            "a new name each time"
        );
        assert_eq!(fs::read(&temp).unwrap(), b"new");
        assert_eq!(
            fs::metadata(&temp).unwrap().permissions().mode() & 0o777,
            0o600
        );
        // The note itself is untouched until the caller renames the temp file.
        assert_eq!(fs::read_to_string(&note).unwrap(), "old");
    }

    #[test]
    fn a_temp_file_in_a_missing_folder_fails_and_leaves_nothing() {
        let root = tmp("temp-missing");
        assert!(write_temp(&root.join("nope").join("a.md"), b"x").is_err());
        assert!(!root.join("nope").exists());
        assert!(leftovers(&root).is_empty());
    }
}
