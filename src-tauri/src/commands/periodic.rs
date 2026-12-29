//! The settings of the weekly and monthly notes for the app (#2111), also on the phone.

use tauri::State;

use super::files::vault_root_of;
use crate::command_error::CommandError;
use crate::fileops;
use crate::moment::Period;
use crate::AppState;

/// The `weekly` or `monthly` settings of `.nixe/config.json` of the vault, read on every call, with
/// the default format filled in.
#[tauri::command]
pub(crate) fn periodic_notes_config(
    state: State<'_, AppState>,
    period: Period,
) -> Result<fileops::DailyNotesConfig, CommandError> {
    Ok(fileops::periodic_notes_config(
        &vault_root_of(&state)?,
        period,
    ))
}
