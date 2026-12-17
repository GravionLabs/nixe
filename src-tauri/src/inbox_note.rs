//! Where a new inbox note goes and how text is appended to a note: for `nixe new` and
//! `append`, and for capture. Builds on every platform.

use std::path::Path;

use crate::fileops::new_note_location;

/// The folder `--inbox` writes to when the vault sets no new-note folder.
const DEFAULT_INBOX: &str = "Inbox";

/// The vault-relative folder (no slashes at the ends) a new note goes to by default.
pub(crate) fn default_folder(root: &Path) -> String {
    let setting = new_note_location(root);
    if setting.location == "folder" {
        setting.folder
    } else {
        String::new()
    }
}

/// The folder of a new inbox note: the new-note folder of the vault, else `Inbox`.
pub(crate) fn inbox_folder(root: &Path) -> String {
    let folder = default_folder(root);
    if folder.is_empty() {
        DEFAULT_INBOX.to_string()
    } else {
        folder
    }
}

/// `existing` with `text` on its own line(s) at the end.
pub(crate) fn appended(mut content: String, text: &str) -> String {
    if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    content.push_str(text);
    if !content.ends_with('\n') {
        content.push('\n');
    }
    content
}
