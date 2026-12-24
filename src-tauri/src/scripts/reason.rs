//! Why a script or a trigger does not run (#1852): a code with parameters and the English text.
//! The frontend has one text per code in the language of the app
//! (`src/app/core/scripts/script-reason.ts`; a spec reads the names below and fails when one has
//! none). `detail` is the English text, for the log and for a code the app does not know.

use std::collections::BTreeMap;

use serde::{Serialize, Serializer};

use crate::command_error::{CommandError, ErrorCode};

/// The codes of [`Reason`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReasonCode {
    Invalid,
    HarnessCopilot,
    ProgramMissing,
    ToolsNeedGrant,
    WatchRoot,
    WatchNotRelative,
    WatchOutside,
    WatchPattern,
    ScheduleIgnored,
    WatchNotText,
    TriggerIgnored,
    OutputReplace,
    UsesSelection,
    InputRequired,
    OutputShow,
    NoGit,
    NoPrefix,
    TriggersOff,
    NotTrusted,
    TrustChanged,
    TriggerNotTrusted,
    FileNotTrusted,
    FileChanged,
    ChangedSinceTrusted,
    AlreadyRunning,
    NotVaultFile,
    FileGone,
    NoRepository,
    NoCommit,
    WorktreeFailed,
    InputCommitFailed,
    RunCommitFailed,
    RunFailed,
    RunEnded,
    NotCommitted,
    ArrivedClosed,
    SwitchedOn,
    ChangedDuringRun,
    DailyLimit,
    VaultBusy,
    /// A text of the runner library, of Git or of the file system: shown as it is.
    Other,
}

impl ReasonCode {
    /// The name on the wire.
    pub fn as_str(self) -> &'static str {
        match self {
            ReasonCode::Invalid => "invalid",
            ReasonCode::HarnessCopilot => "harness-copilot",
            ReasonCode::ProgramMissing => "program-missing",
            ReasonCode::ToolsNeedGrant => "tools-need-grant",
            ReasonCode::WatchRoot => "watch-root",
            ReasonCode::WatchNotRelative => "watch-not-relative",
            ReasonCode::WatchOutside => "watch-outside",
            ReasonCode::WatchPattern => "watch-pattern",
            ReasonCode::ScheduleIgnored => "schedule-ignored",
            ReasonCode::WatchNotText => "watch-not-text",
            ReasonCode::TriggerIgnored => "trigger-ignored",
            ReasonCode::OutputReplace => "output-replace",
            ReasonCode::UsesSelection => "uses-selection",
            ReasonCode::InputRequired => "input-required",
            ReasonCode::OutputShow => "output-show",
            ReasonCode::NoGit => "no-git",
            ReasonCode::NoPrefix => "no-prefix",
            ReasonCode::TriggersOff => "triggers-off",
            ReasonCode::NotTrusted => "not-trusted",
            ReasonCode::TrustChanged => "trust-changed",
            ReasonCode::TriggerNotTrusted => "trigger-not-trusted",
            ReasonCode::FileNotTrusted => "file-not-trusted",
            ReasonCode::FileChanged => "file-changed",
            ReasonCode::ChangedSinceTrusted => "changed-since-trusted",
            ReasonCode::AlreadyRunning => "already-running",
            ReasonCode::NotVaultFile => "not-vault-file",
            ReasonCode::FileGone => "file-gone",
            ReasonCode::NoRepository => "no-repository",
            ReasonCode::NoCommit => "no-commit",
            ReasonCode::WorktreeFailed => "worktree-failed",
            ReasonCode::InputCommitFailed => "input-commit-failed",
            ReasonCode::RunCommitFailed => "run-commit-failed",
            ReasonCode::RunFailed => "run-failed",
            ReasonCode::RunEnded => "run-ended",
            ReasonCode::NotCommitted => "not-committed",
            ReasonCode::ArrivedClosed => "arrived-closed",
            ReasonCode::SwitchedOn => "switched-on",
            ReasonCode::ChangedDuringRun => "changed-during-run",
            ReasonCode::DailyLimit => "daily-limit",
            ReasonCode::VaultBusy => "vault-busy",
            ReasonCode::Other => "other",
        }
    }
}

impl Serialize for ReasonCode {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

/// One reason, as the frontend gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Reason {
    pub code: ReasonCode,
    pub params: BTreeMap<&'static str, String>,
    /// The English text.
    pub detail: String,
    /// The reason inside this one (`run-failed`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cause: Option<Box<Reason>>,
}

impl Reason {
    pub fn new(code: ReasonCode, detail: impl Into<String>) -> Self {
        Reason {
            code,
            params: BTreeMap::new(),
            detail: detail.into(),
            cause: None,
        }
    }

    /// A foreign text without a code of its own.
    pub fn other(detail: impl Into<String>) -> Self {
        Self::new(ReasonCode::Other, detail)
    }

    /// Adds a parameter of the message.
    pub fn with(mut self, key: &'static str, value: impl Into<String>) -> Self {
        self.params.insert(key, value.into());
        self
    }

    pub fn caused_by(mut self, cause: Reason) -> Self {
        self.cause = Some(Box::new(cause));
        self
    }
}

impl std::fmt::Display for Reason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.detail)
    }
}

/// A text of another module: shown as it is.
impl From<String> for Reason {
    fn from(detail: String) -> Self {
        Self::other(detail)
    }
}

/// The error of the vault lock: a held lock has its own code, the rest is shown as it is.
impl From<CommandError> for Reason {
    fn from(error: CommandError) -> Self {
        let code = if error.code == ErrorCode::VaultBusy {
            ReasonCode::VaultBusy
        } else {
            ReasonCode::Other
        };
        Self::new(code, error.detail)
    }
}

/// The English text, for a caller that returns a `String`.
impl From<Reason> for String {
    fn from(reason: Reason) -> Self {
        reason.detail
    }
}
