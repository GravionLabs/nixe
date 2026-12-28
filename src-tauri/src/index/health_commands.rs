//! The Tauri command of the vault health report.

use tauri::State;

use super::commands::IndexState;
use super::health::{self, HealthReport};
use crate::command_error::CommandError;
use crate::commands::files::vault_root_of;
use crate::moment::DatedNotes;
use crate::AppState;

#[tauri::command]
pub async fn vault_health(
    app: State<'_, AppState>,
    state: State<'_, IndexState>,
    exclude: Vec<String>,
) -> Result<HealthReport, CommandError> {
    let dated = vault_root_of(&app)
        .map(|root| DatedNotes::of_vault(&root))
        .unwrap_or_default();
    state
        .read(move |conn| health::report(conn, &exclude, &dated))
        .await
}
