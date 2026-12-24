//! Whether a script can run, and if not, why. The runner has no check that says so without a run,
//! so this does it with its public API (ADR 0011 "Needed from the runner library").

use std::ffi::OsStr;

use agent_scripts::dir::Loaded;
use agent_scripts::harness::{self, Call};
use agent_scripts::run::Host;

use super::program::find_program;
use super::reason::{Reason, ReasonCode};
use super::{needs_grant, tool_name};

/// Why a `copilot` script does not run (ADR 0011 "Harness refused").
pub(super) const COPILOT_REASON: &str = "the harness \"copilot\" does not run scripts in Nixe: Copilot CLI reads .github/copilot/settings.json of the repository and has no flag to skip it";

/// Whether the script can run with `grants`, else why not, without starting anything: valid,
/// a known harness that is not `copilot` and can be limited, its program found on `path`, and a
/// grant for every tool entry that needs one.
pub fn runnable(
    loaded: &Loaded,
    grants: &[String],
    host: &Host,
    path: Option<&OsStr>,
) -> Result<(), Reason> {
    let script = match loaded {
        Ok(script) => script,
        Err(invalid) => return Err(validation(invalid)),
    };
    let harness = harness::find(
        &script.harness,
        &host.harnesses,
        host.config_file.as_deref(),
    )?;
    if harness.id == "copilot" {
        return Err(Reason::new(ReasonCode::HarnessCopilot, COPILOT_REASON));
    }
    harness.argv(Call {
        model: script.model.as_deref(),
        max_turns: script.max_turns,
        tools: &script.tools,
        prompt: &script.prompt,
    })?;
    let program = harness.command.first().map(String::as_str).unwrap_or("");
    if find_program(program, path).is_none() {
        return Err(Reason::new(
            ReasonCode::ProgramMissing,
            format!("{program} was not found: install it and sign in"),
        )
        .with("program", program));
    }
    let mut missing: Vec<&str> = Vec::new();
    for entry in &script.tools {
        let name = tool_name(entry);
        if needs_grant(entry) && !grants.contains(entry) && !missing.contains(&name) {
            missing.push(name);
        }
    }
    if !missing.is_empty() {
        let tools = missing.join(", ");
        return Err(Reason::new(
            ReasonCode::ToolsNeedGrant,
            format!("the tools {tools} need a grant in the trust dialog"),
        )
        .with("tools", tools));
    }
    Ok(())
}

pub(super) fn validation(invalid: &agent_scripts::format::Invalid) -> Reason {
    let errors: Vec<String> = invalid.errors.iter().map(ToString::to_string).collect();
    let errors = errors.join("; ");
    Reason::new(ReasonCode::Invalid, format!("invalid: {errors}")).with("errors", errors)
}
