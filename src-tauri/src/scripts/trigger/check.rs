//! The `triggers` of a script: what Nixe reads of them, and whether the script triggers.

use std::ffi::OsStr;

use agent_scripts::dir::Loaded;
use agent_scripts::format::Target;
use agent_scripts::run::Host;
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};

use super::Config;
use crate::scripts::reason::{Reason, ReasonCode};
use crate::scripts::{grant_tools, runnable, tool_name, uses_selection, Trust};

/// The `triggers` of a script as Nixe reads them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WatchEntries {
    /// The folders or globs, as written.
    pub watch: Vec<String>,
    /// The entries Nixe does not run, each with why.
    pub ignored: Vec<Reason>,
}

/// Reads the `watch` entries of `triggers` (a JSON array); `schedule` entries are poimen's.
pub fn watch_entries(triggers: &serde_json::Value) -> WatchEntries {
    let mut out = WatchEntries::default();
    for entry in triggers.as_array().into_iter().flatten() {
        match (entry.get("watch"), entry.get("schedule")) {
            (Some(serde_json::Value::String(watch)), _) => out.watch.push(watch.clone()),
            (Some(other), _) => out.ignored.push(
                Reason::new(
                    ReasonCode::WatchNotText,
                    format!("watch {other}: must be a folder or a glob"),
                )
                .with("value", other.to_string()),
            ),
            (None, Some(schedule)) => out.ignored.push(
                Reason::new(
                    ReasonCode::ScheduleIgnored,
                    format!("schedule {schedule}: schedules run in poimen, not in Nixe"),
                )
                .with("value", schedule.to_string()),
            ),
            (None, None) => out.ignored.push(
                Reason::new(
                    ReasonCode::TriggerIgnored,
                    format!("{entry}: Nixe knows only watch entries"),
                )
                .with("value", entry.to_string()),
            ),
        }
    }
    out
}

/// The matcher of the `watch` entries: each is a folder or a glob relative to the vault root, and
/// its subfolders are included.
pub fn matcher(watch: &[String]) -> Result<GlobSet, Reason> {
    let mut set = GlobSetBuilder::new();
    for entry in watch {
        let trimmed = entry.trim();
        let trimmed = trimmed.strip_prefix("./").unwrap_or(trimmed);
        let trimmed = trimmed.trim_end_matches('/');
        let bad = |code, why: &str| {
            Err(Reason::new(code, format!("watch {entry:?}: {why}")).with("entry", entry))
        };
        if trimmed.is_empty() || trimmed == "." {
            return bad(
                ReasonCode::WatchRoot,
                "name a folder of the vault, not the vault root",
            );
        }
        if trimmed.starts_with('/') || trimmed.contains('\\') || trimmed.contains(':') {
            return bad(
                ReasonCode::WatchNotRelative,
                "must be relative to the vault root",
            );
        }
        if trimmed.split('/').any(|c| c == ".." || c == ".") {
            return bad(ReasonCode::WatchOutside, "must stay inside the vault");
        }
        let pattern = if trimmed.contains(['*', '?', '[', '{']) {
            trimmed.to_owned()
        } else {
            globset::escape(trimmed)
        };
        for glob in [pattern.clone(), format!("{pattern}/**")] {
            let built = GlobBuilder::new(&glob)
                .literal_separator(true)
                .build()
                .map_err(|e| {
                    Reason::new(ReasonCode::WatchPattern, format!("watch {entry:?}: {e}"))
                        .with("entry", entry)
                        .with("error", e.to_string())
                })?;
            set.add(built);
        }
    }
    set.build().map_err(|e| Reason::other(e.to_string()))
}

/// What the eligibility of a trigger depends on besides the script.
pub struct VaultFacts<'a> {
    /// The vault is a Git repository.
    pub git: bool,
    pub config: &'a Config,
}

/// The trigger of one script as the Scripts list shows it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Check {
    pub watch: Vec<String>,
    pub ignored: Vec<Reason>,
    /// Why it does not trigger; `None` when it does, or when it has no `watch` entry.
    pub reason: Option<Reason>,
}

/// Whether the script triggers, else why not. Grants do not apply to a triggered run, so only what
/// no grant changes blocks it.
pub fn check(
    loaded: &Loaded,
    trust: Trust,
    trigger_trusted: bool,
    vault: &VaultFacts<'_>,
    host: &Host,
    path: Option<&OsStr>,
) -> Check {
    let Ok(script) = loaded else {
        return Check::default();
    };
    let WatchEntries { watch, ignored } =
        watch_entries(&serde_json::to_value(&script.triggers).unwrap_or_default());
    if watch.is_empty() {
        return Check {
            watch,
            ignored,
            reason: None,
        };
    }
    let has_writer = script
        .tools
        .iter()
        .any(|t| matches!(tool_name(t), "Edit" | "Write"));
    let required = script
        .inputs
        .iter()
        .find(|(_, input)| input.required && input.default.is_none());
    let why = |code, text: &str| Some(Reason::new(code, text));
    let reason = if let Err(e) = matcher(&watch) {
        Some(e)
    } else if script.output.target == Target::Replace {
        why(
            ReasonCode::OutputReplace,
            "the output replace needs a selection, which a triggered run does not have",
        )
    } else if uses_selection(script) {
        why(
            ReasonCode::UsesSelection,
            "it uses {selection}, which a triggered run does not have",
        )
    } else if let Some((name, _)) = required {
        why(
            ReasonCode::InputRequired,
            &format!(
                "the input {name} is required and has no default, and nobody can give it to a triggered run"
            ),
        )
        .map(|r| r.with("input", name.clone()))
    } else if script.output.target == Target::Show && !has_writer {
        why(
            ReasonCode::OutputShow,
            "the output show without Edit or Write: the result of a triggered run would reach nobody",
        )
    } else if !vault.git {
        why(
            ReasonCode::NoGit,
            "the vault is no Git repository, so there is no review branch to run on",
        )
    } else if vault.config.prefix.is_empty() {
        why(
            ReasonCode::NoPrefix,
            "the review branch prefix is empty in the settings",
        )
    } else if !vault.config.enabled {
        why(
            ReasonCode::TriggersOff,
            "folder triggers are switched off in the settings",
        )
    } else {
        match trust {
            Trust::Untrusted => why(ReasonCode::NotTrusted, "the script is not trusted"),
            Trust::Changed => why(
                ReasonCode::TrustChanged,
                "the script changed since it was trusted: trust it again",
            ),
            Trust::Trusted if !trigger_trusted => why(
                ReasonCode::TriggerNotTrusted,
                "trusted without the trigger: trust it again with the statement that it runs when files arrive",
            ),
            Trust::Trusted => runnable(loaded, &grant_tools(&script.tools), host, path).err(),
        }
    };
    Check {
        watch,
        ignored,
        reason,
    }
}
