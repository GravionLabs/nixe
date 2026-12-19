//! The saved, unfinished decisions of a review branch, kept inside the Git directory.

use std::fs;
use std::path::Path;

use git2::Repository;

fn state_file(repo: &Repository, name: &str) -> std::path::PathBuf {
    let mut file = String::new();
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' {
            file.push(b as char);
        } else {
            file.push_str(&format!(".{b:02x}"));
        }
    }
    repo.path().join("nixe-review").join(format!("{file}.json"))
}

pub(super) fn clear_state(repo: &Repository, name: &str) {
    let _ = fs::remove_file(state_file(repo, name));
}

/// The saved, unfinished decisions of a branch (an opaque JSON text of the frontend).
pub fn review_state_load(root: &Path, name: &str) -> Result<Option<String>, String> {
    let repo = Repository::open(root).map_err(|_| "the vault is not a Git repository")?;
    Ok(fs::read_to_string(state_file(&repo, name)).ok())
}

/// Saves the decisions of a branch inside the Git directory, so they survive a restart and stay
/// out of the vault. `None` removes them.
pub fn review_state_save(root: &Path, name: &str, state: Option<&str>) -> Result<(), String> {
    let repo = Repository::open(root).map_err(|_| "the vault is not a Git repository")?;
    let file = state_file(&repo, name);
    match state {
        Some(text) => {
            if let Some(dir) = file.parent() {
                fs::create_dir_all(dir).map_err(|err| err.to_string())?;
            }
            fs::write(&file, text).map_err(|err| err.to_string())
        }
        None => {
            clear_state(&repo, name);
            Ok(())
        }
    }
}
