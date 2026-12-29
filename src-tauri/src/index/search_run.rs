//! One run of a search: what stops it, the error it ends with, and the read connection of the
//! searches of the app (#2138).

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::commands::IndexState;
use super::query::Expr;
use super::reader::Reader;
use super::search::{self, SearchHit};
#[cfg(desktop)]
use crate::cli::CliError;
use crate::command_error::{blocking_coded, CommandError, ErrorCode};

/// How long a search of the app, the graph filter, a mind map or MCP may run.
pub const LIMIT: Duration = Duration::from_secs(10);

/// Why a search has no hits.
#[derive(Debug)]
pub enum SearchError {
    /// The index failed.
    Index(rusqlite::Error),
    /// The user typed a newer search.
    Stopped,
    /// It ran longer than `LIMIT`.
    TooLong,
    /// A `/regular expression/` of the query is none, with the reason of the regex crate.
    Invalid(String),
}

impl SearchError {
    /// An error for an expression of `q` that cannot be searched for; asked before any note is
    /// read.
    pub(super) fn check_patterns(q: &Expr) -> Result<(), SearchError> {
        match q.pattern_error() {
            Some(reason) => Err(SearchError::Invalid(reason.to_string())),
            None => Ok(()),
        }
    }
}

impl std::fmt::Display for SearchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SearchError::Index(e) => e.fmt(f),
            SearchError::Stopped => f.write_str("cancelled"),
            SearchError::TooLong => {
                write!(f, "the search took longer than {} seconds", LIMIT.as_secs())
            }
            SearchError::Invalid(reason) => write!(f, "invalid regular expression: {reason}"),
        }
    }
}

impl std::error::Error for SearchError {}

impl From<rusqlite::Error> for SearchError {
    fn from(error: rusqlite::Error) -> Self {
        SearchError::Index(error)
    }
}

impl From<SearchError> for CommandError {
    fn from(error: SearchError) -> Self {
        let detail = error.to_string();
        match error {
            SearchError::Index(_) => CommandError::classify(&detail),
            SearchError::Stopped => CommandError::coded(ErrorCode::Cancelled, detail),
            SearchError::TooLong => CommandError::coded(ErrorCode::SearchTooLong, detail),
            SearchError::Invalid(reason) => {
                CommandError::coded(ErrorCode::InvalidSearch, detail).with("reason", &reason)
            }
        }
    }
}

/// The command line: an expression that is none is a wrong argument.
#[cfg(desktop)]
impl From<SearchError> for CliError {
    fn from(error: SearchError) -> Self {
        match error {
            SearchError::Index(e) => e.into(),
            SearchError::Invalid(_) => CliError::Usage(error.to_string()),
            other => CliError::Failed(other.to_string()),
        }
    }
}

/// The text of MCP.
impl From<SearchError> for String {
    fn from(error: SearchError) -> Self {
        match error {
            SearchError::Index(e) => format!("index: {e}"),
            other => other.to_string(),
        }
    }
}

/// What ends a search before its last note: a newer search, or its deadline. The search asks
/// `check` between two notes.
pub struct Stop {
    /// The ticket of this search and the newest one handed out.
    ticket: Option<(u64, Arc<AtomicU64>)>,
    deadline: Option<Instant>,
    clock: Box<dyn Fn() -> Instant + Send>,
}

impl Stop {
    /// Nothing ends the search (the CLI, which has Ctrl+C).
    pub fn never() -> Self {
        Self {
            ticket: None,
            deadline: None,
            clock: Box::new(Instant::now),
        }
    }

    /// Ends the search `LIMIT` from now.
    pub fn limited() -> Self {
        Self::limited_by(Instant::now)
    }

    /// `limited` with the time read from `clock`.
    pub(crate) fn limited_by(clock: impl Fn() -> Instant + Send + 'static) -> Self {
        Self {
            ticket: None,
            deadline: Some(clock() + LIMIT),
            clock: Box::new(clock),
        }
    }

    /// An error when the search has to end now.
    pub fn check(&self) -> Result<(), SearchError> {
        let late = self.deadline.is_some_and(|end| (self.clock)() >= end);
        // Read after the clock: a search that is both superseded and late was stopped.
        match &self.ticket {
            Some((mine, newest)) if newest.load(Ordering::SeqCst) != *mine => {
                Err(SearchError::Stopped)
            }
            _ if late => Err(SearchError::TooLong),
            _ => Ok(()),
        }
    }
}

/// The searches the user types: each stops the ones before it. Those of one vault take turns on a
/// read connection of their own, so the other index reads never wait for a search.
#[derive(Default, Clone)]
pub(crate) struct Searches {
    reader: Reader,
    newest: Arc<AtomicU64>,
}

impl Searches {
    /// The `Stop` of a new search. Every search that has one from before ends at its next check,
    /// so take it before waiting for anything.
    pub(crate) fn next(&self) -> Stop {
        self.next_by(Instant::now)
    }

    /// `next` with the time read from `clock`.
    pub(crate) fn next_by(&self, clock: impl Fn() -> Instant + Send + 'static) -> Stop {
        let mine = self.newest.fetch_add(1, Ordering::SeqCst) + 1;
        Stop {
            ticket: Some((mine, self.newest.clone())),
            ..Stop::limited_by(clock)
        }
    }

    /// Searches the index at `db`, in the calling thread.
    pub(crate) fn notes(
        &self,
        db: &Path,
        query: &str,
        stop: &Stop,
    ) -> Result<Vec<SearchHit>, SearchError> {
        // Only a failure of the index reopens the connection; a stopped search keeps it.
        self.reader.read_or(db, SearchError::Index, |conn| {
            match search::search_until(conn, query, stop) {
                Err(SearchError::Index(e)) => Err(SearchError::Index(e)),
                ended => Ok(ended),
            }
        })?
    }
}

impl IndexState {
    /// The search of the open vault that `stop` belongs to, off the main thread.
    pub(crate) async fn search(
        &self,
        query: String,
        stop: Stop,
    ) -> Result<Vec<SearchHit>, CommandError> {
        let db = self.db()?;
        let searches = self.searches.clone();
        blocking_coded(move || searches.notes(&db, &query, &stop)).await
    }
}

#[path = "search_run_tests.rs"]
#[cfg(test)]
mod tests;
