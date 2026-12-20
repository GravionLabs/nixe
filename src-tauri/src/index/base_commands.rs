//! The commands of a `.base` file, answered from the index.

use tauri::State;

use super::commands::IndexState;
use crate::bases::{self, BaseResult, BaseView, SortKey};
use crate::command_error::CommandError;
use crate::moment::{Locale, Now};
use crate::AppState;

/// The views of the `.base` file with the text `source`, in the order of the file.
#[tauri::command]
pub fn base_views(source: String) -> Result<Vec<BaseView>, CommandError> {
    bases::views(&source).map_err(CommandError::from)
}

/// The table of a view (index in `base_views`; default: the first table view) of the `.base` file
/// with the text `source`, answered from the index. `sort` comes before the sort of the view. The
/// locale tokens of `format()` follow the language of the open vault.
#[tauri::command]
pub async fn base_query(
    state: State<'_, IndexState>,
    app_state: State<'_, AppState>,
    source: String,
    view: Option<usize>,
    sort: Option<SortKey>,
    this_file: Option<String>,
) -> Result<BaseResult, CommandError> {
    let conn = state.conn()?;
    let millis = chrono::Utc::now().timestamp_millis();
    let root = crate::commands::files::vault_root_of(&app_state).ok();
    crate::command_error::blocking_coded(move || {
        let locale = root.map_or_else(Locale::default, |r| Locale::of_vault(&r));
        bases::query(
            &conn,
            &source,
            view,
            sort.as_ref(),
            this_file.as_deref(),
            Now { millis, locale },
        )
    })
    .await
}
