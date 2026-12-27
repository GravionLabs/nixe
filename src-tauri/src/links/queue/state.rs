//! The state file of a vault and the event of a change.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::copies::has_old_copy;
use super::{state_path, Changed, Entry, FormatState, Job, Queue};

/// The file of a vault.
#[derive(Debug, Default, Serialize, Deserialize)]
pub(super) struct VaultState {
    /// Canonical.
    pub(super) root: PathBuf,
    /// Keyed by the note below the root, with `/`.
    #[serde(default)]
    pub(super) notes: BTreeMap<String, Entry>,
}

impl Queue {
    /// The states of the notes of the vault at `root` (canonical).
    pub fn states(&self, root: &Path) -> BTreeMap<String, Entry> {
        let _files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        load(&state_path(&self.app_data, root))
            .map(|s| s.notes)
            .unwrap_or_default()
    }

    /// Records the outcome of one format, logs a failure and tells the frontend. A format that
    /// failed but has an old copy is still `done`.
    pub(super) fn set(&self, job: &Job, format: &str, result: Result<(), String>) {
        let state = match result {
            Ok(()) => FormatState::Done,
            Err(reason) if has_old_copy(job, format) => {
                log::warn!(
                    "link archive: {}: {format} kept as it was: {reason}",
                    job.note
                );
                FormatState::Done
            }
            Err(reason) => {
                log::warn!("link archive: {}: {format} unavailable: {reason}", job.note);
                FormatState::Unavailable { reason }
            }
        };
        let queued = (self.clock)().to_rfc3339();
        self.update(&job.root, &job.note, |notes| {
            let entry = notes.entry(job.note.clone()).or_insert_with(|| Entry {
                url: job.url.clone(),
                queued,
                formats: BTreeMap::new(),
                print: None,
            });
            entry.formats.insert(format.to_string(), state);
        });
    }

    /// Changes the state file of `root` and sends the entry of `note` to the frontend.
    pub(super) fn update(
        &self,
        root: &Path,
        note: &str,
        change: impl FnOnce(&mut BTreeMap<String, Entry>),
    ) {
        let formats = {
            let _files = self.files.lock().unwrap_or_else(|e| e.into_inner());
            let path = state_path(&self.app_data, root);
            let mut state = load(&path).unwrap_or_default();
            state.root = root.to_path_buf();
            change(&mut state.notes);
            if let Err(e) = save(&path, &state) {
                log::warn!("link archive: {}: {e}", path.display());
            }
            state
                .notes
                .get(note)
                .map(|e| e.formats.clone())
                .unwrap_or_default()
        };
        (self.notify)(&Changed {
            root: crate::path_to_string(root),
            note: note.to_string(),
            formats,
        });
    }
}

pub(super) fn load(path: &Path) -> Option<VaultState> {
    let text = std::fs::read_to_string(path).ok()?;
    match serde_json::from_str(&text) {
        Ok(state) => Some(state),
        Err(e) => {
            log::warn!("link archive: {}: {e}; ignored", path.display());
            None
        }
    }
}

/// A temp file and a rename: a crash leaves the old or the new state, never half of one.
fn save(path: &Path, state: &VaultState) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    crate::write::write_atomic(path, text.as_bytes()).map_err(|e| e.to_string())
}
