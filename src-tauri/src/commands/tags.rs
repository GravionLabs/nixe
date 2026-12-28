//! Commands that change the tags of the vault.

use crate::command_error::{blocking, CommandError};
use crate::{vault, AppState};

use tauri::State;

use super::files::vault_root_of;
use super::vault_git::identity_of;

/// Renames the tag `from` to `to` in the body and the frontmatter of every note, as one operation
/// that `undo_vault_operation` takes back (#2108). Tags nested below it follow. Returns the changed
/// notes and those that were skipped, with the reason.
#[tauri::command]
pub(crate) async fn rename_tag(
    state: State<'_, AppState>,
    from: String,
    to: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<vault::ops::Done<vault::retag::Renamed>, CommandError> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    blocking(move || vault::retag::rename_tag(&root, &from, &to, fallback.as_ref())).await
}
