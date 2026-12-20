//! The `file://` URL of a local test repository.

use std::path::Path;

/// `file:///tmp/x`, on Windows `file:///C:/x`: libgit2 opens no URL with a drive as its host.
pub(crate) fn file_url(path: &Path) -> String {
    let path = path.to_string_lossy().replace('\\', "/");
    format!("file:///{}", path.trim_start_matches('/'))
}
