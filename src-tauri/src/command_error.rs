//! The error of a command that the frontend translates (#333): `{ code, params, detail }`.
//!
//! The core still builds English sentences (`Result<_, String>`; CLI and MCP print them as
//! before). A command turns that sentence into a code at its edge: `CommandError::from(String)`
//! recognises the errors a user can meet, everything else is `unknown` with the raw text as
//! `detail`. The frontend maps `code` and `params` to a `$localize` message
//! (`src/app/core/i18n/command-error.ts`); `detail` is the English text for the log.

use std::collections::BTreeMap;

use serde::Serialize;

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
    TokenEmpty,
    Unknown,
}

impl ErrorCode {
    /// Every code, for the tests.
    pub const ALL: [ErrorCode; 15] = [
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
        ErrorCode::TokenEmpty,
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
            ErrorCode::TokenEmpty => "token-empty",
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

    /// Recognises the English text of the core; `unknown` keeps it as `detail`.
    pub fn classify(raw: &str) -> Self {
        let text = raw.trim();
        let lower = text.to_ascii_lowercase();
        for (prefix, code) in [
            ("auth-required:", ErrorCode::AuthRequired),
            ("auth-failed:", ErrorCode::AuthFailed),
        ] {
            if let Some(host) = text.strip_prefix(prefix) {
                return Self::new(code, raw).with("host", host.trim());
            }
        }
        let code = match lower.as_str() {
            "cancelled" => ErrorCode::Cancelled,
            "no vault is open" => ErrorCode::NoVault,
            "nothing to commit" => ErrorCode::NothingToSave,
            "the token is empty" => ErrorCode::TokenEmpty,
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
