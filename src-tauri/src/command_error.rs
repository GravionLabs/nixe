//! The error of a command that the frontend translates (#333): `{ code, params, detail }`.
//!
//! The core still builds English sentences (`Result<_, String>`; CLI and MCP print them as
//! before). A command turns that sentence into a code at its edge: `CommandError::from(String)`
//! recognises the errors a user can meet, everything else is `unknown` with the raw text as
//! `detail`. The frontend maps `code` and `params` to a `$localize` message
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
    Unknown,
}

impl ErrorCode {
    /// Every code, for the tests.
    #[cfg(test)]
    pub const ALL: [ErrorCode; 25] = [
        ErrorCode::NoVault,
        ErrorCode::NotARepository,
        ErrorCode::NoRemote,
        ErrorCode::AuthRequired,
        ErrorCode::AuthFailed,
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
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| CommandError::classify(&e.to_string()))?
        .map_err(CommandError::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code_of(raw: &str) -> ErrorCode {
        CommandError::classify(raw).code
    }

    #[test]
    fn every_code_has_a_distinct_name() {
        let names: std::collections::BTreeSet<_> =
            ErrorCode::ALL.iter().map(|c| c.as_str()).collect();
        assert_eq!(names.len(), ErrorCode::ALL.len());
    }

    #[test]
    fn serialises_as_code_params_detail() {
        let json = serde_json::to_value(CommandError::classify("auth-failed:github.com")).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "code": "auth-failed",
                "params": { "host": "github.com" },
                "detail": "auth-failed:github.com"
            })
        );
    }

    #[test]
    fn a_network_error_with_an_os_error_is_network() {
        for raw in [
            "https://x: io: Connection refused (os error 111)",
            "operation timed out (os error 110)",
        ] {
            assert_eq!(code_of(raw), ErrorCode::Network, "{raw}");
        }
    }

    #[test]
    fn an_io_error_is_write_failed_or_read_failed_for_a_read() {
        let raw = "a.pdf: Is a directory (os error 21)";
        assert_eq!(CommandError::classify(raw).code, ErrorCode::WriteFailed);
        assert_eq!(CommandError::read(raw).code, ErrorCode::ReadFailed);
    }

    #[test]
    fn auth_required_carries_the_host() {
        let e = CommandError::classify("auth-required:ghe.example.com");
        assert_eq!(e.code, ErrorCode::AuthRequired);
        assert_eq!(e.params["host"], "ghe.example.com");
    }

    #[test]
    fn auth_failed_carries_the_host() {
        let e = CommandError::classify("auth-failed:github.com");
        assert_eq!(e.code, ErrorCode::AuthFailed);
        assert_eq!(e.params["host"], "github.com");
    }

    #[test]
    fn file_errors() {
        let c = code_of;
        assert_eq!(c("outside the vault: /x/a.md"), ErrorCode::OutsideVault);
        assert_eq!(
            c("a.md: Permission denied (os error 13)"),
            ErrorCode::NoPermission
        );
        assert_eq!(c("not allowed to write: /x/a.txt"), ErrorCode::NoPermission);
        assert_eq!(c("/x/a.md: no such file or folder"), ErrorCode::NotFound);
        assert_eq!(
            c("a.md: No such file or directory (os error 2)"),
            ErrorCode::NotFound
        );
        assert_eq!(c("already exists: /x/a.md"), ErrorCode::AlreadyExists);
        assert_eq!(c("not a file name: a/b"), ErrorCode::InvalidName);
        assert_eq!(c("invalid note name: a/b"), ErrorCode::InvalidName);
        assert_eq!(
            c("a.md: Is a directory (os error 21)"),
            ErrorCode::WriteFailed
        );
        assert_eq!(
            CommandError::read("a.md: Is a directory (os error 21)").code,
            ErrorCode::ReadFailed
        );
        assert_eq!(c("something odd"), ErrorCode::Unknown);
    }

    #[test]
    fn already_exists_prefix_carries_the_path() {
        let e = CommandError::classify("already exists: /x/a.md");
        assert_eq!(e.params["path"], "/x/a.md");
    }

    #[test]
    fn no_remote() {
        assert_eq!(
            code_of("the repository has no remote named origin"),
            ErrorCode::NoRemote
        );
        assert_eq!(code_of("no upstream configured"), ErrorCode::NoRemote);
    }

    #[test]
    fn network() {
        assert_eq!(
            code_of("failed to resolve address for github.com"),
            ErrorCode::Network
        );
        assert_eq!(code_of("operation timed out"), ErrorCode::Network);
    }

    #[test]
    fn a_network_prefix_wins_over_the_words_after_it() {
        assert_eq!(
            code_of("network: the remote did not answer"),
            ErrorCode::Network
        );
    }

    #[test]
    fn repository_missing() {
        assert_eq!(
            code_of(crate::vault::profile::REPOSITORY_MISSING),
            ErrorCode::RepositoryMissing
        );
    }

    #[test]
    fn conflict() {
        assert_eq!(
            code_of("rebase stopped by a conflict in a.md"),
            ErrorCode::Conflict
        );
    }

    #[test]
    fn not_a_repository() {
        assert_eq!(
            code_of("the vault is not a Git repository"),
            ErrorCode::NotARepository
        );
        assert_eq!(
            code_of("could not find repository at '/x'"),
            ErrorCode::NotARepository
        );
    }

    #[test]
    fn nothing_to_save() {
        assert_eq!(code_of("nothing to commit"), ErrorCode::NothingToSave);
    }

    #[test]
    fn no_author() {
        assert_eq!(
            code_of("config value 'user.name' was not found"),
            ErrorCode::NoAuthor
        );
    }

    #[test]
    fn sign_in_errors() {
        let e = CommandError::classify("client-id-missing:ghe.example.com");
        assert_eq!(e.code, ErrorCode::ClientIdMissing);
        assert_eq!(e.params["host"], "ghe.example.com");
        assert_eq!(code_of(device::EXPIRED), ErrorCode::SignInExpired);
        assert_eq!(code_of(device::DENIED), ErrorCode::SignInDenied);
        assert_eq!(
            code_of("network error during the sign-in"),
            ErrorCode::Network
        );
    }

    #[test]
    fn no_vault() {
        assert_eq!(code_of("no vault is open"), ErrorCode::NoVault);
    }

    #[test]
    fn cancelled() {
        assert_eq!(code_of("cancelled"), ErrorCode::Cancelled);
    }

    #[test]
    fn invalid_url() {
        assert_eq!(
            code_of("only https urls of github.com or a configured host, without credentials, are supported"),
            ErrorCode::InvalidUrl
        );
    }

    #[test]
    fn target_missing() {
        assert_eq!(
            code_of("the target folder does not exist"),
            ErrorCode::TargetMissing
        );
    }

    #[test]
    fn already_exists_carries_the_path() {
        let e = CommandError::classify("/home/a/notes already exists");
        assert_eq!(e.code, ErrorCode::AlreadyExists);
        assert_eq!(e.params["path"], "/home/a/notes");
    }

    #[test]
    fn token_empty() {
        assert_eq!(code_of("the token is empty"), ErrorCode::TokenEmpty);
    }

    #[test]
    fn unknown_keeps_the_raw_text() {
        let e = CommandError::classify("something odd happened");
        assert_eq!(e.code, ErrorCode::Unknown);
        assert!(e.params.is_empty());
        assert_eq!(e.detail, "something odd happened");
    }

    #[test]
    fn the_source_texts_of_the_core_still_classify() {
        assert_eq!(
            crate::gitclone::CANCELLED,
            ErrorCode::Cancelled.as_str(),
            "the clone cancel text is the code name"
        );
    }
}
