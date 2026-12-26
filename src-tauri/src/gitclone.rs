//! Clone a vault from a GitHub HTTPS url into a new folder (#78). The token comes from the same
//! keychain entry as for sync (#74). A failed or cancelled clone removes the folder it created.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use git2::{build::RepoBuilder, FetchOptions};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::command_error::{CommandError, ErrorCode};
use crate::credentials::{TokenStore, PLATFORM_STORE};
use crate::gitproxy;
use crate::gitsync::{callbacks, is_github_https, with_auth};

/// Event with the progress of the running clone (payload: `CloneProgress`).
pub const CLONE_PROGRESS_EVENT: &str = "git-clone-progress";
/// Error text of a clone the user cancelled.
pub const CANCELLED: &str = "cancelled";

/// Objects received so far of the total the remote announced.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CloneProgress {
    pub received: usize,
    pub total: usize,
}

/// Name of the folder a url clones into: its last path segment without `.git`.
/// `None` when that is empty or not a plain folder name.
pub fn repo_name(url: &str) -> Option<String> {
    // A local repository on Windows is a path with backslashes.
    let trimmed = url.trim().trim_end_matches(['/', '\\']);
    let last = trimmed.rsplit(['/', '\\', ':']).next()?;
    let name = last.strip_suffix(".git").unwrap_or(last);
    let plain = !name.is_empty()
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    plain.then(|| name.to_owned())
}

/// The folder a clone goes into. On mobile the app has no folder picker: it is the Documents
/// folder of the app, and what the webview names is ignored.
pub fn target_folder(
    mobile: bool,
    parent: Option<String>,
    documents: Option<PathBuf>,
) -> Result<PathBuf, String> {
    let folder = if mobile {
        documents
    } else {
        parent.map(PathBuf::from)
    };
    folder.ok_or_else(|| "the target folder does not exist".into())
}

/// Clones `url` into `<parent>/<repo name>` and returns that folder. The folder must not exist
/// yet. Any failure, including a cancel (`cancel` becomes true), removes what was created.
pub fn clone_vault(
    url: &str,
    parent: &Path,
    store: &dyn TokenStore,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(CloneProgress),
) -> Result<PathBuf, CommandError> {
    if !parent.is_dir() {
        return Err(CommandError::coded(
            ErrorCode::TargetMissing,
            "the target folder does not exist",
        ));
    }
    let name =
        repo_name(url).ok_or_else(|| CommandError::plain("the url has no repository name"))?;
    let dest = parent.join(name);
    // Claim the folder atomically: only a folder this call created is ever removed.
    std::fs::create_dir(&dest).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            let shown = dest.display().to_string();
            CommandError::coded(ErrorCode::AlreadyExists, format!("{shown} already exists"))
                .with("path", &shown)
        } else {
            CommandError::io(&dest, &e, ErrorCode::WriteFailed)
        }
    })?;
    let result = with_auth(url, store, |auth| {
        let mut cb = callbacks(auth);
        cb.transfer_progress(|p| {
            progress(CloneProgress {
                received: p.received_objects(),
                total: p.total_objects(),
            });
            !cancel.load(Ordering::SeqCst)
        });
        let mut fo = FetchOptions::new();
        fo.remote_callbacks(cb);
        fo.proxy_options(gitproxy::options());
        RepoBuilder::new()
            .fetch_options(fo)
            .clone(url, &dest)
            .map(|_| ())
            .map_err(|e| gitproxy::explain(e, None, None, url))
    });
    match result {
        Ok(()) if !cancel.load(Ordering::SeqCst) => Ok(dest),
        other => {
            // This call created the folder, so everything in it is ours.
            let _ = std::fs::remove_dir_all(&dest);
            match other {
                _ if cancel.load(Ordering::SeqCst) => {
                    Err(CommandError::coded(ErrorCode::Cancelled, CANCELLED))
                }
                Err(e) => Err(e),
                Ok(()) => unreachable!(),
            }
        }
    }
}

/// Clones a vault into `parent` (on mobile into Documents, without a `parent`); returns the path of
/// the new folder. A missing or rejected token gives
/// `auth-required:<host>` / `auth-failed:<host>`, a cancel gives `cancelled`.
#[tauri::command]
pub async fn git_clone_vault(
    app: AppHandle,
    state: State<'_, crate::AppState>,
    url: String,
    parent: Option<String>,
) -> Result<String, crate::command_error::CommandError> {
    let url = url.trim().to_owned();
    if !is_github_https(&url) {
        return Err("only https urls of github.com or a configured host, without credentials, are supported".into());
    }
    let parent = target_folder(cfg!(mobile), parent, app.path().document_dir().ok())?;
    app.state::<crate::access::Access>().folder(&parent)?;
    let cancel: Arc<AtomicBool> = state.clone_cancel.clone();
    cancel.store(false, Ordering::SeqCst);
    crate::command_error::blocking_coded(move || {
        let mut last = None;
        let mut emit = |p: CloneProgress| {
            // Once per percent, not once per object.
            let step = (p.received * 100).checked_div(p.total);
            if step != last {
                last = step;
                let _ = app.emit(CLONE_PROGRESS_EVENT, p);
            }
        };
        let dest = clone_vault(&url, &parent, &PLATFORM_STORE, &cancel, &mut emit)?;
        Ok::<_, CommandError>(crate::path_to_string(&dest))
    })
    .await
}

/// Stops the running clone; its folder is removed.
#[tauri::command]
pub fn git_clone_cancel(state: State<'_, crate::AppState>) {
    state.clone_cancel.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::MemoryStore;
    use crate::test_dir::TestDir;
    use std::fs;

    fn tmp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-gitclone-{name}-"))
    }

    /// A repository with one commit; cloning it by path needs no token.
    fn source(name: &str) -> (TestDir, String) {
        let root = tmp(&format!("{name}-root"));
        let dir = root.join(format!("{name}-src.git"));
        fs::create_dir_all(&dir).unwrap();
        let repo = git2::Repository::init(&dir).unwrap();
        fs::write(dir.join("a.md"), "one").unwrap();
        let mut idx = repo.index().unwrap();
        idx.add_path(Path::new("a.md")).unwrap();
        let tree = repo.find_tree(idx.write_tree().unwrap()).unwrap();
        let sig = git2::Signature::now("T", "t@t").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();
        // file:// goes through the pack transport, which reports progress; a bare path does not.
        let url = crate::test_url::file_url(&dir);
        (root, url)
    }

    #[test]
    fn name_comes_from_the_last_segment() {
        for (url, name) in [
            ("https://github.com/a/notes.git", "notes"),
            ("https://github.com/a/notes", "notes"),
            ("https://github.com/a/my-vault.v2/", "my-vault.v2"),
            ("/tmp/x/src.git", "src"),
        ] {
            assert_eq!(repo_name(url).as_deref(), Some(name), "{url}");
        }
        for url in [
            "",
            "https://github.com/a/.git",
            "https://github.com/a/..",
            "a/b c",
        ] {
            assert_eq!(repo_name(url), None, "{url}");
        }
    }

    #[test]
    fn on_mobile_the_clone_goes_into_documents() {
        let documents = Some(PathBuf::from("/app/Documents"));
        for parent in [None, Some("/elsewhere".to_owned())] {
            assert_eq!(
                target_folder(true, parent, documents.clone()),
                Ok(PathBuf::from("/app/Documents"))
            );
        }
        assert_eq!(
            target_folder(false, Some("/home/me".into()), documents.clone()),
            Ok(PathBuf::from("/home/me"))
        );
        assert!(target_folder(false, None, documents).is_err());
        assert!(target_folder(true, None, None).is_err());
    }

    #[test]
    fn clones_into_a_folder_named_after_the_repository() {
        let (_src, url) = source("ok");
        let parent = tmp("ok-parent");
        let mut seen = Vec::new();
        let dest = clone_vault(
            &url,
            &parent,
            &MemoryStore::default(),
            &AtomicBool::new(false),
            &mut |p| seen.push(p),
        )
        .unwrap();
        assert_eq!(dest, parent.join("ok-src"));
        assert_eq!(fs::read_to_string(dest.join("a.md")).unwrap(), "one");
        assert!(seen
            .last()
            .is_some_and(|p| p.received == p.total && p.total > 0));
    }

    #[test]
    fn a_cancelled_clone_removes_the_partial_folder() {
        let (_src, url) = source("cancel");
        let parent = tmp("cancel-parent");
        let cancel = AtomicBool::new(false);
        // Cancel as soon as the first progress arrives.
        let err = clone_vault(&url, &parent, &MemoryStore::default(), &cancel, &mut |_| {
            cancel.store(true, Ordering::SeqCst)
        })
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::Cancelled);
        assert_eq!(err.detail, CANCELLED);
        assert!(!parent.join("cancel-src").exists());
    }

    #[test]
    fn a_failed_clone_removes_the_partial_folder() {
        let parent = tmp("fail-parent");
        let url = tmp("fail-root")
            .join("missing")
            .to_string_lossy()
            .into_owned();
        let err = clone_vault(
            &url,
            &parent,
            &MemoryStore::default(),
            &AtomicBool::new(false),
            &mut |_| {},
        );
        assert!(err.is_err());
        assert!(!parent.join("missing").exists());
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 0);
    }

    #[test]
    fn an_existing_folder_is_never_touched() {
        let (_src, url) = source("exists");
        let parent = tmp("exists-parent");
        fs::create_dir_all(parent.join("exists-src")).unwrap();
        fs::write(parent.join("exists-src/keep.md"), "mine").unwrap();
        let err = clone_vault(
            &url,
            &parent,
            &MemoryStore::default(),
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::AlreadyExists);
        assert!(err.detail.ends_with("already exists"), "{err}");
        assert!(parent.join("exists-src/keep.md").exists());
        assert!(clone_vault(
            &url,
            &parent.join("nope"),
            &MemoryStore::default(),
            &AtomicBool::new(false),
            &mut |_| {}
        )
        .is_err());
    }

    #[test]
    fn a_github_url_without_a_token_asks_for_one_and_leaves_nothing() {
        let parent = tmp("auth-parent");
        let err = clone_vault(
            "https://github.com/a/private.git",
            &parent,
            &MemoryStore::default(),
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::AuthRequired);
        assert_eq!(err.params["host"], "github.com");
        assert_eq!(err.detail, "auth-required:github.com");
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 0);
    }
}
