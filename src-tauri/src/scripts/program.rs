//! Where the program of a harness command is, looked up as the runner does.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

/// The program of a harness command as the runner resolves it: an absolute path, or a name in a
/// directory of `path`.
pub(super) fn find_program(program: &str, path: Option<&OsStr>) -> Option<PathBuf> {
    let p = Path::new(program);
    if p.is_absolute() {
        return is_program(p).then(|| p.to_owned());
    }
    let name: OsString = if cfg!(windows) && p.extension().is_none() {
        format!("{program}.exe").into()
    } else {
        program.into()
    };
    std::env::split_paths(path?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(&name))
        .find(|file| is_program(file))
}

#[cfg(unix)]
fn is_program(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata()
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(not(unix))]
fn is_program(p: &Path) -> bool {
    p.is_file()
}
