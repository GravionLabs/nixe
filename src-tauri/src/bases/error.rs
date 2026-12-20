//! The error of `views` and `query` (#1645).

use crate::command_error::{CommandError, ErrorCode};

/// An error of `views` or `query`. The message of a base is the one the tab shows ("The values to
/// sort and group by are too large."), so it carries its code (`base`) and no word of it is read
/// as the code of another error; one of the index is the English text of the database.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// The base, a view or a note cannot be answered: the message names why.
    Base(String),
    /// The vault index could not be read.
    Index(String),
}

impl Error {
    /// A failed read of the vault index.
    pub(super) fn index(error: rusqlite::Error) -> Self {
        Error::Index(error.to_string())
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Base(message) | Error::Index(message) => f.write_str(message),
        }
    }
}

impl From<String> for Error {
    fn from(message: String) -> Self {
        Error::Base(message)
    }
}

impl From<&str> for Error {
    fn from(message: &str) -> Self {
        Error::Base(message.to_owned())
    }
}

impl From<Error> for CommandError {
    fn from(error: Error) -> Self {
        match error {
            Error::Base(message) => CommandError::coded(ErrorCode::Base, &message),
            Error::Index(message) => CommandError::classify(&message),
        }
    }
}
