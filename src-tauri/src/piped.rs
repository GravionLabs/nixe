//! Where piped content (`nixe -`) waits for the viewer (#777).
//!
//! The place is fixed per user: a second instance only forwards its arguments, so the running one
//! must find the file from the bare `-`. It is `nixe-stdin/stdin.md` in the cache directory of the
//! app, never in the shared temp directory. The directory is private (0700 on Unix; on Windows it
//! inherits the access list of the user profile), the file is 0600 and a symlink in its place is
//! replaced, not followed. The running app removes the directory when it quits, and a start
//! without piped content removes what an earlier run left.

#[cfg(desktop)]
use std::io::{self, Write};
use std::path::PathBuf;

/// The frontend recognizes piped content by this suffix (`STDIN_FILE_SUFFIX` in `backend.ts`).
const DIR: &str = "nixe-stdin";
const FILE: &str = "stdin.md";

/// The file of the piped content; `None` when the environment names no home directory.
pub(crate) fn file_path() -> Option<PathBuf> {
    cache_dir(|name| std::env::var_os(name).map(PathBuf::from))
        .map(|cache| cache.join(DIR).join(FILE))
}

/// The cache directory of the app, without a running app (the same place Tauri resolves).
fn cache_dir(var: impl Fn(&str) -> Option<PathBuf>) -> Option<PathBuf> {
    // A relative path would depend on the working directory of each instance.
    let var = |name: &str| var(name).filter(|path| path.is_absolute());
    let base = if cfg!(target_os = "macos") || cfg!(target_os = "ios") {
        var("HOME").map(|home| home.join("Library/Caches"))
    } else if cfg!(windows) {
        var("LOCALAPPDATA")
    } else {
        var("XDG_CACHE_HOME").or_else(|| var("HOME").map(|home| home.join(".cache")))
    };
    base.map(|base| base.join(crate::APP_IDENTIFIER))
}

/// Stores `content` in `path`, whose directory is made private first.
#[cfg(desktop)]
pub(crate) fn write(path: &std::path::Path, content: &[u8]) -> io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    private_dir(dir)?;
    // A new file renamed into place: `create_new` never opens what is already there, the rename
    // replaces a symlink itself, and the running app never reads half of the content.
    let temp = dir.join(format!("{FILE}.{}", std::process::id()));
    let _ = std::fs::remove_file(&temp);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let written = options
        .open(&temp)
        .and_then(|mut file| file.write_all(content))
        .and_then(|()| std::fs::rename(&temp, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    written
}

/// Creates `dir` for the current user only. A symlink or a file in its place is refused, and so is
/// a directory of another user (its mode cannot be changed).
#[cfg(desktop)]
fn private_dir(dir: &std::path::Path) -> io::Result<()> {
    if let Some(parent) = dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        let mut builder = builder;
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder
    };
    match builder.create(dir) {
        Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
        _ => {}
    }
    if !std::fs::symlink_metadata(dir)?.is_dir() {
        return Err(io::Error::other("not a directory"));
    }
    #[cfg(unix)]
    std::fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}

/// Removes the piped content at `path` together with its directory. Nothing there is not an error.
#[cfg(desktop)]
pub(crate) fn remove(path: &std::path::Path) {
    let Some(dir) = path.parent() else {
        return;
    };
    if let Err(e) = std::fs::remove_dir_all(dir) {
        if e.kind() != io::ErrorKind::NotFound {
            log::warn!("piped content not removed: {e}");
        }
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;
    use std::path::Path;

    fn target(root: &Path) -> PathBuf {
        root.join("cache").join(DIR).join(FILE)
    }

    #[cfg(unix)]
    fn mode(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        fs::symlink_metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn content_is_written_and_replaced() {
        let root = TestDir::new("nixe-piped-write-");
        let path = target(&root);
        write(&path, b"# first, and longer").unwrap();
        write(&path, b"# second").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "# second");
        let left: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(left, [FILE]);
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_can_read_the_content() {
        let root = TestDir::new("nixe-piped-mode-");
        let path = target(&root);
        write(&path, b"secret").unwrap();
        assert_eq!(mode(path.parent().unwrap()), 0o700);
        assert_eq!(mode(&path), 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn an_open_directory_and_file_are_closed() {
        use std::os::unix::fs::PermissionsExt;
        let root = TestDir::new("nixe-piped-open-");
        let path = target(&root);
        let dir = path.parent().unwrap();
        fs::create_dir_all(dir).unwrap();
        fs::write(&path, "old").unwrap();
        fs::set_permissions(dir, fs::Permissions::from_mode(0o777)).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o666)).unwrap();
        write(&path, b"secret").unwrap();
        assert_eq!(mode(dir), 0o700);
        assert_eq!(mode(&path), 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_in_place_of_the_file_is_not_followed() {
        let root = TestDir::new("nixe-piped-link-");
        let path = target(&root);
        let victim = root.join("victim");
        fs::write(&victim, "untouched").unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&victim, &path).unwrap();
        write(&path, b"secret").unwrap();
        assert_eq!(fs::read_to_string(&victim).unwrap(), "untouched");
        assert!(fs::symlink_metadata(&path).unwrap().is_file());
        assert_eq!(fs::read_to_string(&path).unwrap(), "secret");
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_in_place_of_the_directory_is_refused() {
        let root = TestDir::new("nixe-piped-dirlink-");
        let path = target(&root);
        let elsewhere = root.join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        fs::create_dir_all(root.join("cache")).unwrap();
        std::os::unix::fs::symlink(&elsewhere, path.parent().unwrap()).unwrap();
        assert!(write(&path, b"secret").is_err());
        assert!(fs::read_dir(&elsewhere).unwrap().next().is_none());
    }

    #[test]
    fn removal_deletes_the_content_and_its_directory_only() {
        let root = TestDir::new("nixe-piped-remove-");
        let path = target(&root);
        write(&path, b"secret").unwrap();
        remove(&path);
        assert!(!path.parent().unwrap().exists());
        assert!(root.join("cache").is_dir());
        remove(&path); // nothing left: no error
    }

    #[test]
    fn the_cache_directory_belongs_to_the_user() {
        let root = TestDir::new("nixe-piped-cache-");
        let var = |name: &str| match name {
            "HOME" => Some(root.join("home")),
            "LOCALAPPDATA" => Some(root.join("local")),
            _ => None,
        };
        let expected = if cfg!(target_os = "macos") {
            root.join("home/Library/Caches")
        } else if cfg!(windows) {
            root.join("local")
        } else {
            root.join("home/.cache")
        };
        assert_eq!(cache_dir(var), Some(expected.join("dev.nixe.app")));
        // Without a home there is no fallback to a shared directory.
        assert_eq!(cache_dir(|_| None), None);
        assert_eq!(cache_dir(|_| Some(PathBuf::from("relative"))), None);
    }
}
