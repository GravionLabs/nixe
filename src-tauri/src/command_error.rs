//! The error of a command that the frontend translates (#333): `{ code, params, detail }`.
//!
//! The core still builds English sentences (`Result<_, String>`; CLI and MCP print them as
//! before). A command turns that sentence into a code at its edge: `CommandError::from(String)`
//! recognises the errors a user can meet, everything else is `unknown` with the raw text as
//! `detail`. A module that knows the code of its errors carries it from the source instead
//! (`CommandError::coded`; the bases with `bases::Error`, #1645), so no word of its message is
//! read as another code. The frontend maps `code` and `params` to a `$localize` message
//! (`src/app/core/i18n/command-error.ts`); `detail` is the English text for the log.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::gitprovider::device;

/// The codes of `CommandError`. The frontend has one message per code; a spec reads the names
/// below and fails when one has none.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum ErrorCode {
    NoVault,
    NotARepository,
    NoRemote,
    AuthRequired,
    AuthFailed,
    PushRejected,
    Network,
    Conflict,
    NothingToSave,
    NoAuthor,
    Cancelled,
    InvalidUrl,
    TargetMissing,
    AlreadyExists,
    RepositoryMissing,
    TokenEmpty,
    ClientIdMissing,
    SignInExpired,
    SignInDenied,
    NotFound,
    NoPermission,
    OutsideVault,
    InvalidName,
    ReadFailed,
    WriteFailed,
    VaultBusy,
    RepairFailed,
    /// An error of a `.base` file; the frontend shows its own message (`detail`).
    Base,
    Unknown,
}

impl ErrorCode {
    /// Every code, for the tests.
    #[cfg(test)]
    pub const ALL: [ErrorCode; 29] = [
        ErrorCode::NoVault,
        ErrorCode::NotARepository,
        ErrorCode::NoRemote,
        ErrorCode::AuthRequired,
        ErrorCode::AuthFailed,
        ErrorCode::PushRejected,
        ErrorCode::Network,
        ErrorCode::Conflict,
        ErrorCode::NothingToSave,
        ErrorCode::NoAuthor,
        ErrorCode::Cancelled,
        ErrorCode::InvalidUrl,
        ErrorCode::TargetMissing,
        ErrorCode::AlreadyExists,
        ErrorCode::RepositoryMissing,
        ErrorCode::TokenEmpty,
        ErrorCode::ClientIdMissing,
        ErrorCode::SignInExpired,
        ErrorCode::SignInDenied,
        ErrorCode::NotFound,
        ErrorCode::NoPermission,
        ErrorCode::OutsideVault,
        ErrorCode::InvalidName,
        ErrorCode::ReadFailed,
        ErrorCode::WriteFailed,
        ErrorCode::VaultBusy,
        ErrorCode::RepairFailed,
        ErrorCode::Base,
        ErrorCode::Unknown,
    ];

    /// The name on the wire.
    pub fn as_str(self) -> &'static str {
        match self {
            ErrorCode::NoVault => "no-vault",
            ErrorCode::NotARepository => "not-a-repository",
            ErrorCode::NoRemote => "no-remote",
            ErrorCode::AuthRequired => "auth-required",
            ErrorCode::AuthFailed => "auth-failed",
            ErrorCode::PushRejected => "push-rejected",
            ErrorCode::Network => "network",
            ErrorCode::Conflict => "conflict",
            ErrorCode::NothingToSave => "nothing-to-save",
            ErrorCode::NoAuthor => "no-author",
            ErrorCode::Cancelled => "cancelled",
            ErrorCode::InvalidUrl => "invalid-url",
            ErrorCode::TargetMissing => "target-missing",
            ErrorCode::AlreadyExists => "already-exists",
            ErrorCode::RepositoryMissing => "repository-missing",
            ErrorCode::TokenEmpty => "token-empty",
            ErrorCode::ClientIdMissing => "client-id-missing",
            ErrorCode::SignInExpired => "sign-in-expired",
            ErrorCode::SignInDenied => "sign-in-denied",
            ErrorCode::NotFound => "not-found",
            ErrorCode::NoPermission => "no-permission",
            ErrorCode::OutsideVault => "outside-vault",
            ErrorCode::InvalidName => "invalid-name",
            ErrorCode::ReadFailed => "read-failed",
            ErrorCode::WriteFailed => "write-failed",
            ErrorCode::VaultBusy => "vault-busy",
            ErrorCode::RepairFailed => "repair-failed",
            ErrorCode::Base => "base",
            ErrorCode::Unknown => "unknown",
        }
    }
}

/// An error of a command: a code with parameters and the raw English text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CommandError {
    #[serde(serialize_with = "serialize_code")]
    pub code: ErrorCode,
    pub params: BTreeMap<String, String>,
    /// The raw English text, for the log.
    pub detail: String,
}

fn serialize_code<S: serde::Serializer>(code: &ErrorCode, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(code.as_str())
}

impl CommandError {
    /// The error of a module that knows its code: `classify` never reads its text.
    pub fn coded(code: ErrorCode, detail: &str) -> Self {
        Self::new(code, detail)
    }

    fn new(code: ErrorCode, detail: &str) -> Self {
        Self {
            code,
            params: BTreeMap::new(),
            detail: detail.to_owned(),
        }
    }

    fn with(mut self, key: &str, value: &str) -> Self {
        self.params.insert(key.to_owned(), value.to_owned());
        self
    }

    /// The errors of the file, vault and export commands (#334), by the sentences of `fileops`,
    /// `write`, `attachments` and the `std::io` messages.
    fn classify_file(lower: &str) -> Option<ErrorCode> {
        let has = |words: &[&str]| words.iter().any(|w| lower.contains(w));
        Some(if has(&["outside the vault", "not a path of the vault"]) {
            ErrorCode::OutsideVault
        } else if has(&["permission denied", "os error 13", "not allowed to write"]) {
            ErrorCode::NoPermission
        } else if has(&[
            "no such file",
            "os error 2)",
            "cannot find the file",
            "cannot find the path",
        ]) {
            ErrorCode::NotFound
        } else if has(&[
            "not a file name",
            "not a file path",
            "not a note file",
            "invalid note name",
            "not a path in the vault",
        ]) {
            ErrorCode::InvalidName
        } else {
            return None;
        })
    }

    /// The last resort for the file errors: an I/O error or a size limit that no other code
    /// claimed (a network error with an OS error text is `network`, so this runs after it).
    fn is_file_io(lower: &str) -> bool {
        ["(os error", "not a regular file", "too large"]
            .iter()
            .any(|w| lower.contains(w))
    }

    /// `classify` for a command that reads: an I/O error that is no other code is `read-failed`.
    pub fn read(raw: impl Into<String>) -> Self {
        let mut e = Self::classify(&raw.into());
        if e.code == ErrorCode::WriteFailed {
            e.code = ErrorCode::ReadFailed;
        }
        e
    }

    /// Recognises the English text of the core; `unknown` keeps it as `detail`.
    pub fn classify(raw: &str) -> Self {
        let text = raw.trim();
        let lower = text.to_ascii_lowercase();
        for (prefix, code) in [
            ("auth-required:", ErrorCode::AuthRequired),
            ("auth-failed:", ErrorCode::AuthFailed),
            (device::CLIENT_ID_MISSING, ErrorCode::ClientIdMissing),
        ] {
            if let Some(host) = text.strip_prefix(prefix) {
                return Self::new(code, raw).with("host", host.trim());
            }
        }
        // `push-rejected:<ref>: <server message>` (`gitsync::push_refspecs`); the message is the
        // server's and may hold words of another code.
        if let Some(rest) = text.strip_prefix(crate::gitsync::PUSH_REJECTED) {
            let (reference, message) = rest.split_once(": ").unwrap_or((rest, ""));
            return Self::new(ErrorCode::PushRejected, raw)
                .with("ref", reference.trim())
                .with("message", message.trim());
        }
        // `vault-busy: …` (`git::lock`): another Git writer held the vault past the timeout.
        if text.starts_with(crate::git::lock::VAULT_BUSY) {
            return Self::new(ErrorCode::VaultBusy, raw);
        }
        // `repair-failed: <reason>` (`gitsync::repair`): the state an interrupted sync left
        // cannot be repaired without a guess; the reason may hold words of another code.
        if let Some(reason) = text.strip_prefix(crate::gitsync::repair::REPAIR_FAILED) {
            return Self::new(ErrorCode::RepairFailed, raw).with("reason", reason.trim());
        }
        // The rest of the text is of a library and may hold words of another code.
        if text.starts_with("network:") {
            return Self::new(ErrorCode::Network, raw);
        }
        let code = match lower.as_str() {
            "cancelled" => ErrorCode::Cancelled,
            "no vault is open" => ErrorCode::NoVault,
            "nothing to commit" => ErrorCode::NothingToSave,
            device::EXPIRED => ErrorCode::SignInExpired,
            device::DENIED => ErrorCode::SignInDenied,
            "the token is empty" => ErrorCode::TokenEmpty,
            crate::vault::profile::REPOSITORY_MISSING => ErrorCode::RepositoryMissing,
            "the target folder does not exist" => ErrorCode::TargetMissing,
            "the vault is not a git repository" => ErrorCode::NotARepository,
            _ => ErrorCode::Unknown,
        };
        if code != ErrorCode::Unknown {
            return Self::new(code, raw);
        }
        if let Some(path) = text.strip_suffix(" already exists") {
            return Self::new(ErrorCode::AlreadyExists, raw).with("path", path);
        }
        if let Some(path) = text.strip_prefix("already exists:") {
            return Self::new(ErrorCode::AlreadyExists, raw).with("path", path.trim());
        }
        if let Some(code) = Self::classify_file(&lower) {
            return Self::new(code, raw);
        }
        if lower.starts_with("only https urls") {
            return Self::new(ErrorCode::InvalidUrl, raw);
        }
        let has = |words: &[&str]| words.iter().any(|w| lower.contains(w));
        let code = if has(&["could not find repository", "not a git repository"]) {
            ErrorCode::NotARepository
        } else if has(&["no author", "user.name", "user.email"]) {
            ErrorCode::NoAuthor
        } else if has(&["conflict"]) {
            ErrorCode::Conflict
        } else if has(&["no remote", "no upstream", "upstream"])
            || (lower.contains("remote") && lower.contains("not"))
        {
            ErrorCode::NoRemote
        } else if has(&[
            "network",
            "resolve",
            "connect",
            "timed out",
            "timeout",
            "unreachable",
            "offline",
            "dns",
        ]) {
            ErrorCode::Network
        } else if Self::is_file_io(&lower) {
            ErrorCode::WriteFailed
        } else {
            ErrorCode::Unknown
        };
        Self::new(code, raw)
    }
}

impl From<String> for CommandError {
    fn from(raw: String) -> Self {
        Self::classify(&raw)
    }
}

impl From<&str> for CommandError {
    fn from(raw: &str) -> Self {
        Self::classify(raw)
    }
}

/// Runs a blocking job of the core on the blocking pool and turns its error into a code.
pub async fn blocking<T, F>(job: F) -> Result<T, CommandError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    blocking_coded(job).await
}

/// `blocking` for a job whose error carries its code (`bases::Error`): it converts by its own
/// `From`, a text by `classify`.
pub async fn blocking_coded<T, E, F>(job: F) -> Result<T, CommandError>
where
    T: Send + 'static,
    E: Into<CommandError> + Send + 'static,
    F: FnOnce() -> Result<T, E> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| CommandError::classify(&e.to_string()))?
        .map_err(Into::into)
}

#[cfg(test)]
mod tests;
