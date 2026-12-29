//! The read connection the index read commands share (#1659).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use rusqlite::Connection;

use super::commands::IndexState;
use super::open;
use crate::command_error::CommandError;

impl IndexState {
    /// A new connection to the index of the vault.
    pub(crate) fn conn(&self) -> Result<Connection, String> {
        open(&self.db()?).map_err(|e| e.to_string())
    }

    pub(super) fn db(&self) -> Result<PathBuf, String> {
        let db = self.db.lock().unwrap().clone();
        Ok(db.ok_or("no vault is indexed yet")?)
    }

    /// Runs `read` on the shared read connection of the indexed vault, off the main thread.
    pub(crate) async fn read<T, F>(&self, read: F) -> Result<T, CommandError>
    where
        T: Send + 'static,
        F: FnOnce(&Connection) -> rusqlite::Result<T> + Send + 'static,
    {
        let read = |conn: &_| read(conn).map_err(|e| e.to_string());
        self.reader.read(self.db()?, read).await
    }
}

/// One connection to an index, opened by the first read and reused by the next ones. The reads
/// take turns on it; a read of another index file, or one
/// that failed, opens it anew.
#[derive(Default, Clone)]
pub(crate) struct Reader(Arc<Mutex<Option<(PathBuf, Connection)>>>);

impl Reader {
    /// Runs `read` on the connection to the index at `db`, in the calling thread.
    pub(crate) fn read_now<T>(
        &self,
        db: &Path,
        read: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        self.read_or(db, |e| e.to_string(), read)
    }

    /// `read_now` with an error of its own; `unopened` makes it from the failure to open `db`.
    pub(crate) fn read_or<T, E>(
        &self,
        db: &Path,
        unopened: impl FnOnce(rusqlite::Error) -> E,
        read: impl FnOnce(&Connection) -> Result<T, E>,
    ) -> Result<T, E> {
        let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if slot.as_ref().is_none_or(|(open_on, _)| open_on != db) {
            *slot = None;
            *slot = Some((db.to_path_buf(), open(db).map_err(unopened)?));
        }
        let (_, conn) = slot.as_ref().expect("the reader was just opened");
        let answer = read(conn);
        if answer.is_err() {
            *slot = None;
        }
        answer
    }

    /// Runs `read` on the connection to the index at `db` on the blocking pool, so the main thread
    /// stays free.
    pub(crate) async fn read<T, F>(&self, db: PathBuf, read: F) -> Result<T, CommandError>
    where
        T: Send + 'static,
        F: FnOnce(&Connection) -> Result<T, String> + Send + 'static,
    {
        let reader = self.clone();
        crate::command_error::blocking(move || reader.read_now(&db, read)).await
    }
}

#[cfg(test)]
mod tests;
