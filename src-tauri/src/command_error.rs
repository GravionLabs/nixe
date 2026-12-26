//! The error of a command that the frontend translates (#333): `{ code, params, detail }`.
//!
//! A module that knows the code of its errors carries it from the source (#1645, #1676): the
//! bases with `bases::Error`, Git, sync and the file operations (`git`, `gitsync`, `fileops`)
//! return `CommandError` themselves, built with `coded`, `git` (by the class and code of a
//! libgit2 error) and `io` (by the kind of an I/O error), so no word of a message is read as
//! another code. The other modules still build English sentences (`Result<_, String>`; CLI and
//! MCP print them as before) and a command turns such a foreign sentence into a code at its
//! edge: `CommandError::from(String)` (`classify`) recognises a prefix of a code, a whole
//! sentence or a phrase of a library message, never a word that a path or a user's text may
//! hold; everything else is `unknown` with the raw text as `detail`. The frontend maps `code`
//! and `params` to a `$localize` message (`src/app/core/i18n/command-error.ts`); `detail` is the
//! English text, which `Display` and `String::from` give to the CLI and MCP.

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
    /// The proxy of Git refused or did not answer (param `proxy`), see `gitproxy`.
    ProxyFailed,
    Conflict,
    /// A merge, cherry-pick or revert is unfinished: nothing is committed or synced.
    UnfinishedMerge,
    /// The operation an Undo names is not the last one any more.
    NotLastOperation,
    NothingToSave,
    /// A discard or restore of a file of Git LFS, see `git::lfs`.
    LfsFile,
    /// A sync would have to overwrite an LFS file with a change that no commit of Nixe holds.
    LfsBlocked,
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
    /// A path the user did not choose, see `access`.
    NotChosen,
    /// A program or script, which a link never opens, see `open`.
    NotOpenable,
    /// An error of a `.base` file; the frontend shows its own message (`detail`).
    Base,
    Unknown,
}

impl ErrorCode {
    /// Every code, for the tests.
    #[cfg(test)]
    pub const ALL: [ErrorCode; 35] = [
        ErrorCode::NoVault,
        ErrorCode::NotARepository,
        ErrorCode::NoRemote,
        ErrorCode::AuthRequired,
        ErrorCode::AuthFailed,
        ErrorCode::PushRejected,
        ErrorCode::Network,
        ErrorCode::ProxyFailed,
        ErrorCode::Conflict,
        ErrorCode::UnfinishedMerge,
        ErrorCode::NothingToSave,
        ErrorCode::LfsFile,
        ErrorCode::LfsBlocked,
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
        ErrorCode::NotChosen,
        ErrorCode::NotOpenable,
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
            ErrorCode::ProxyFailed => "proxy-failed",
            ErrorCode::Conflict => "conflict",
            ErrorCode::UnfinishedMerge => "unfinished-merge",
            ErrorCode::NotLastOperation => "not-last-operation",
            ErrorCode::NothingToSave => "nothing-to-save",
            ErrorCode::LfsFile => "lfs-file",
            ErrorCode::LfsBlocked => "lfs-blocked",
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
            ErrorCode::NotChosen => "not-chosen",
            ErrorCode::NotOpenable => "not-openable",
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

/// Phrases of the messages of libgit2, the HTTP client and the OS that name a network failure.
/// Whole phrases, so a path such as `Projects/Network plan.md` names none of them.
const NETWORK_PHRASES: [&str; 12] = [
    "failed to resolve address",
    "could not resolve host",
    "failed to lookup address",
    "dns error",
    "failed to connect to",
    "connection refused",
    "connection reset",
    "connection timed out",
    "operation timed out",
    "network is unreachable",
    "host is unreachable",
    "no route to host",
];

/// The starts of the messages of libgit2 for a failed transfer that it files under the class `Os`:
/// a socket that fails or times out below TLS, and the same in WinHTTP (#1829).
const TRANSFER_FAILURES: [&str; 4] = [
    "SSL error: syscall failure",
    "failed to send request",
    "failed to receive response",
    "failed to read data",
];

impl CommandError {
    /// The error of a module that knows its code: `classify` never reads its text.
    pub fn coded(code: ErrorCode, detail: impl Into<String>) -> Self {
        Self {
            code,
            params: BTreeMap::new(),
            detail: detail.into(),
        }
    }

    /// An error without a code of its own: the frontend shows `detail` (`unknown`).
    pub fn plain(detail: impl Into<String>) -> Self {
        Self::coded(ErrorCode::Unknown, detail)
    }

    fn new(code: ErrorCode, detail: &str) -> Self {
        Self::coded(code, detail)
    }

    /// Adds a parameter of the message.
    pub fn with(mut self, key: &str, value: &str) -> Self {
        self.params.insert(key.to_owned(), value.to_owned());
        self
    }

    /// The same error with `prefix` before its text: the code and the parameters stay.
    pub fn prefixed(mut self, prefix: &str) -> Self {
        self.detail = format!("{prefix}{}", self.detail);
        self
    }

    /// A libgit2 error, by its class and code and not by its message: a failure of the
    /// network (class `Net`, code `Timeout`, and the `Os` errors of `TRANSFER_FAILURES`, which
    /// only their fixed start tells from a file error) is `network`, a conflict `conflict`, a folder
    /// without a repository `not-a-repository`; any other is `unknown` with the message as
    /// `detail`. The classes `Http` and `Ssh` are not `network`: libgit2 also uses them for the
    /// answer of a server it reached (an HTTP 403 or 404, a rejected login, code `Auth`), whose
    /// text the user has to see.
    pub fn git(error: &git2::Error) -> Self {
        use git2::{ErrorClass as Class, ErrorCode as Git};
        if let Some(rest) = error.message().strip_prefix(crate::gitproxy::PROXY_FAILED) {
            return Self::proxy_failed(error.message(), rest);
        }
        let code = match (error.class(), error.code()) {
            (Class::Net, _) | (_, Git::Timeout) => ErrorCode::Network,
            (Class::Os, _)
                if TRANSFER_FAILURES
                    .iter()
                    .any(|start| error.message().starts_with(start)) =>
            {
                ErrorCode::Network
            }
            (_, Git::Conflict | Git::MergeConflict | Git::Unmerged) => ErrorCode::Conflict,
            (Class::Repository, Git::NotFound) => ErrorCode::NotARepository,
            _ => ErrorCode::Unknown,
        };
        Self::new(code, error.message())
    }

    /// An I/O error at `path`, by its kind: `not-found`, `no-permission`, `already-exists`
    /// (param `path`), else `fallback` (`read-failed` or `write-failed`). The text is
    /// `<path>: <error>`.
    pub fn io(path: &std::path::Path, error: &std::io::Error, fallback: ErrorCode) -> Self {
        use std::io::ErrorKind;
        let shown = path.display().to_string();
        let detail = format!("{shown}: {error}");
        match error.kind() {
            ErrorKind::NotFound => Self::new(ErrorCode::NotFound, &detail),
            ErrorKind::PermissionDenied => Self::new(ErrorCode::NoPermission, &detail),
            ErrorKind::AlreadyExists => {
                Self::new(ErrorCode::AlreadyExists, &detail).with("path", &shown)
            }
            _ => Self::new(fallback, &detail),
        }
    }

    /// The file errors of the modules that still return a sentence (`write`, `attachments`, the
    /// export, #334): a prefix of their own sentences, or the `std::io` text after the last
    /// `": "` (a path stands before it).
    fn classify_file(lower: &str) -> Option<ErrorCode> {
        let starts = |prefixes: &[&str]| prefixes.iter().any(|p| lower.starts_with(p));
        if starts(&["outside the vault:", "not a path of the vault:"]) {
            return Some(ErrorCode::OutsideVault);
        }
        if starts(&["not allowed to write:"]) {
            return Some(ErrorCode::NoPermission);
        }
        if starts(&[
            "not a file name:",
            "not a file path:",
            "not a note file:",
            "invalid note name:",
        ]) || lower.ends_with(": not a path in the vault")
            || lower.ends_with(": not a note file (.md)")
        {
            return Some(ErrorCode::InvalidName);
        }
        let io = lower.rsplit(": ").next().unwrap_or(lower);
        let has = |words: &[&str]| words.iter().any(|w| io.contains(w));
        if has(&["permission denied", "(os error 13)", "access is denied"]) {
            Some(ErrorCode::NoPermission)
        } else if has(&[
            "no such file or directory",
            // `fileops`, when a module hands its error on as text (`vault::ops`).
            "no such file or folder",
            "(os error 2)",
            "cannot find the file",
            "cannot find the path",
        ]) {
            Some(ErrorCode::NotFound)
        } else {
            None
        }
    }

    /// The last resort for the file errors: an I/O error or a size limit that no other code
    /// claimed (a network error with an OS error text is `network`, so this runs after it).
    /// Only the sentence before the first `": "` or the text after the last one is read, where
    /// the modules put their own words; a path stands between them.
    fn is_file_io(lower: &str) -> bool {
        let head = lower.split(": ").next().unwrap_or(lower);
        let tail = lower.rsplit(": ").next().unwrap_or(lower);
        tail.contains("(os error")
            || [head, tail].iter().any(|part| {
                part.starts_with("not a regular file")
                    || part.ends_with(" too large")
                    || *part == "too large"
                    || part.contains(" too large (limit ")
            })
    }

    /// `classify` for a command that reads: an I/O error that is no other code is `read-failed`.
    pub fn read(raw: impl Into<String>) -> Self {
        let mut e = Self::classify(&raw.into());
        if e.code == ErrorCode::WriteFailed {
            e.code = ErrorCode::ReadFailed;
        }
        e
    }

    /// Recognises a foreign English text: a prefix of a code, a whole sentence, a sentence of a
    /// file error or a phrase of a library message. A single word that a path or a note may
    /// hold (`network`, `conflict`, `remote`) is never enough; `unknown` keeps the text as
    /// `detail`.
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
            return Self::push_rejected(raw, rest);
        }
        // `proxy-failed:<proxy>: <message>` (`gitproxy`); the message is a library's.
        if let Some(rest) = text.strip_prefix(crate::gitproxy::PROXY_FAILED) {
            return Self::proxy_failed(raw, rest);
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
        // `git::ensure_finished`, also behind the prefix of a commit before an operation, whose
        // caller turned the error into its text.
        if text == crate::git::UNFINISHED_MERGE
            || text
                .strip_suffix(crate::git::UNFINISHED_MERGE)
                .is_some_and(|before| before.starts_with("could not commit before the "))
        {
            return Self::new(ErrorCode::UnfinishedMerge, raw);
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
            device::NETWORK => ErrorCode::Network,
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
        let has = |phrases: &[&str]| phrases.iter().any(|p| lower.contains(p));
        let code = if lower.starts_with("could not find repository") {
            ErrorCode::NotARepository
        } else if lower.starts_with("config value 'user.name'")
            || lower.starts_with("config value 'user.email'")
            || lower.starts_with("no author:")
        {
            ErrorCode::NoAuthor
        } else if has(&[
            "conflict prevents checkout",
            "conflicts prevent checkout",
            "unresolved conflicts",
        ]) {
            ErrorCode::Conflict
        } else if (lower.starts_with("remote '") && lower.contains("' does not exist"))
            || lower.starts_with("no upstream configured")
        {
            ErrorCode::NoRemote
        } else if has(&NETWORK_PHRASES) {
            ErrorCode::Network
        } else if Self::is_file_io(&lower) {
            ErrorCode::WriteFailed
        } else {
            ErrorCode::Unknown
        };
        Self::new(code, raw)
    }

    /// `proxy-failed:<proxy>: <message>`; `rest` is the text after the prefix.
    fn proxy_failed(raw: &str, rest: &str) -> Self {
        let proxy = rest.split_once(": ").map_or(rest, |(proxy, _)| proxy);
        Self::new(ErrorCode::ProxyFailed, raw).with("proxy", proxy.trim())
    }

    /// `push-rejected:<ref>: <server message>`; `rest` is the text after the prefix.
    pub(crate) fn push_rejected(raw: &str, rest: &str) -> Self {
        let (reference, message) = rest.split_once(": ").unwrap_or((rest, ""));
        Self::new(ErrorCode::PushRejected, raw)
            .with("ref", reference.trim())
            .with("message", message.trim())
    }
}

impl std::fmt::Display for CommandError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.detail)
    }
}

impl std::error::Error for CommandError {}

/// The English text, for a caller that prints it (CLI, MCP) or still returns a `String`.
impl From<CommandError> for String {
    fn from(error: CommandError) -> Self {
        error.detail
    }
}

impl From<git2::Error> for CommandError {
    fn from(error: git2::Error) -> Self {
        Self::git(&error)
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

/// `blocking` for a job whose error carries its code (`bases::Error`, `CommandError`): it
/// converts by its own `From`, a text by `classify`.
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
