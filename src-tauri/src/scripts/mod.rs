//! Agent scripts (#297, ADR 0011), desktop only: the scripts of `.agents/scripts/*.md` in the vault
//! root, whether each can run, the trust per script by content hash, and a run of a trusted script
//! through the embedded runner (GravionLabs/agent-scripts) with Stop.
//!
//! The runner of `v0.3.0` has no check that says without a run whether a script can run, so
//! [`runnable`] does it with its public API (ADR 0011 "Needed from the runner library").
//!
//! [`trigger`] runs trusted scripts with a folder trigger (#299).

mod program;
pub mod reason;
pub mod trigger;
pub mod trust;

use crate::command_error::CommandError;
use std::collections::{BTreeMap, HashMap};
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use agent_scripts::dir::{self, Loaded};
use agent_scripts::expand;
use agent_scripts::format::{self, Script, Target};
use agent_scripts::harness::{self, Call};
use agent_scripts::run::{self as runner, Host, Request, Status};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};

use crate::login_path::login_path;
use crate::AppState;
use program::find_program;
use reason::{Reason, ReasonCode};

/// The tools that trusting a script allows; every other tool entry needs a grant (ADR 0011 "Tools").
const WITHOUT_GRANT: [&str; 5] = ["Read", "Grep", "Glob", "Edit", "Write"];

/// Why a `copilot` script does not run (ADR 0011 "Harness refused").
const COPILOT_REASON: &str = "the harness \"copilot\" does not run scripts in Nixe: Copilot CLI reads .github/copilot/settings.json of the repository and has no flag to skip it";

/// The trust state of a script.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Trust {
    Untrusted,
    Trusted,
    /// Trusted once, but the content changed since: it has no grants until trusted again.
    Changed,
}

/// A declared input of a script.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputInfo {
    pub name: String,
    pub description: Option<String>,
    pub default: Option<String>,
    pub required: bool,
}

/// One validation problem of an invalid script.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IssueInfo {
    /// The frontmatter key (`output.path`), or `frontmatter`, `body` or `file`.
    pub key: String,
    pub reason: String,
}

/// One script of the vault, as the Scripts list and the trust dialog show it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptInfo {
    /// Vault-relative, `/`-separated: `.agents/scripts/<name>.md`.
    pub file: String,
    pub name: String,
    pub description: Option<String>,
    /// `None` for an invalid script whose harness cannot be read.
    pub harness: Option<String>,
    pub model: Option<String>,
    /// `show`, `file`, `append` or `replace`; `None` for an invalid script.
    pub output: Option<&'static str>,
    pub output_path: Option<String>,
    pub tools: Vec<String>,
    pub inputs: Vec<InputInfo>,
    /// As written in the file.
    pub triggers: serde_json::Value,
    /// The prompt (the body); empty for an invalid script.
    pub prompt: String,
    /// The frontmatter as written, without its `---` lines; empty when the file has none.
    pub frontmatter: String,
    /// The SHA-256 (hex) of the file bytes the other fields were read from.
    pub sha256: String,
    pub valid: bool,
    /// Why the script is invalid.
    pub validation: Option<Reason>,
    /// The same, one entry per problem with the key it belongs to; empty for a valid script.
    pub issues: Vec<IssueInfo>,
    pub runnable: bool,
    /// Why the script cannot run.
    pub reason: Option<Reason>,
    /// Why the script cannot run whatever is granted; `None` when only grants (or nothing) are
    /// missing.
    pub blocked: Option<Reason>,
    /// The tool entries that need a grant, each once, in the order of the script.
    pub grant_tools: Vec<String>,
    /// The prompt or the output path holds `{selection}`.
    pub uses_selection: bool,
    pub trust: Trust,
    /// The granted tool entries; empty unless `trust` is `trusted`.
    pub grants: Vec<String>,
    /// The folders or globs of the `watch` entries of `triggers` (#299).
    pub watch: Vec<String>,
    /// The trigger entries Nixe does not run, each with why (`schedule` entries run in poimen).
    pub ignored_triggers: Vec<Reason>,
    /// The trust of the current hash includes the trigger statement.
    pub trigger_trusted: bool,
    /// The folder trigger runs when files arrive.
    pub trigger_active: bool,
    /// Why a script with a `watch` entry does not trigger; `None` when it does or has none.
    pub trigger_reason: Option<Reason>,
}

/// The end of a run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    /// `ok`, `error`, `failed`, `timeout`, `cancelled` or `refused`.
    pub status: &'static str,
    pub reason: Option<Reason>,
    /// The answer of the agent. For the target `replace` the frontend replaces the selection with
    /// it (#792).
    pub text: String,
    /// Relative to the repository root; `None` outside Git or without a start.
    pub changed_files: Option<Vec<String>>,
    pub output_error: Option<String>,
    /// The output target of the script that ran; `None` when it was refused before it was read.
    pub target: Option<&'static str>,
}

fn refused(reason: impl Into<Reason>, target: Option<&'static str>) -> RunResult {
    RunResult {
        status: Status::Refused.as_str(),
        reason: Some(reason.into()),
        text: String::new(),
        changed_files: None,
        output_error: None,
        target,
    }
}

fn target_name(target: Target) -> &'static str {
    match target {
        Target::Show => "show",
        Target::File => "file",
        Target::Append => "append",
        Target::Replace => "replace",
    }
}

/// The host of a run in Nixe: the user's harness config and state directory, no user scripts, and
/// Nixe applies `replace` itself.
pub fn nixe_host() -> Host {
    Host {
        user_scripts: None,
        replace: true,
        ..Host::user()
    }
}

/// The key of a vault in the trust store and the run registry.
fn vault_key(vault: &Path) -> Result<String, String> {
    dunce::canonicalize(vault)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("{}: {e}", vault.display()))
}

fn scripts_dir(vault: &Path) -> PathBuf {
    vault.join(dir::PROJECT_SCRIPTS)
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The file of the vault-relative script path `file`: only `.agents/scripts/<name>.md`, one level,
/// and it must still be in that folder once links are followed.
fn script_path(vault: &Path, file: &str) -> Result<PathBuf, String> {
    let not_a_script = || format!("{file}: not a script of {}", dir::PROJECT_SCRIPTS);
    let name = file
        .strip_prefix(dir::PROJECT_SCRIPTS)
        .and_then(|rest| rest.strip_prefix('/'))
        .filter(|name| {
            name.ends_with(".md")
                && !name.contains(['/', '\\'])
                && Path::new(name).file_name() == Some(OsStr::new(name))
        })
        .ok_or_else(not_a_script)?;
    let path = scripts_dir(vault).join(name);
    let folder = dunce::canonicalize(scripts_dir(vault)).map_err(|e| format!("{file}: {e}"))?;
    let real = dunce::canonicalize(&path).map_err(|e| format!("{file}: {e}"))?;
    if real.parent() != Some(folder.as_path()) || !real.is_file() {
        return Err(not_a_script());
    }
    Ok(path)
}

/// One read of a script file.
struct Read {
    sha256: String,
    frontmatter: String,
    loaded: Loaded,
}

/// Reads a script file once: its hash, its frontmatter and what the runner makes of exactly these
/// bytes (with the check against the other scripts of its folder).
fn read_script(path: &Path) -> Result<Read, String> {
    let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let sha256 = sha256_hex(&bytes);
    let frontmatter = std::str::from_utf8(&bytes)
        .ok()
        .and_then(|text| format::split_frontmatter(text).ok())
        .map(|(front, _)| front.to_owned())
        .unwrap_or_default();
    let loaded = dir::load_bytes(path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Read {
        sha256,
        frontmatter,
        loaded,
    })
}

/// The tool of an entry: the part before its `(`.
fn tool_name(entry: &str) -> &str {
    entry.split_once('(').map_or(entry, |(name, _)| name)
}

fn needs_grant(entry: &str) -> bool {
    !WITHOUT_GRANT.contains(&tool_name(entry))
}

/// The tool entries of `tools` that need a grant, each once.
fn grant_tools(tools: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for entry in tools {
        if needs_grant(entry) && !out.contains(entry) {
            out.push(entry.clone());
        }
    }
    out
}

fn uses_selection(script: &Script) -> bool {
    [Some(&script.prompt), script.output.path.as_ref()]
        .into_iter()
        .flatten()
        .any(|text| expand::placeholders(text).contains(&"selection"))
}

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

fn validation(invalid: &agent_scripts::format::Invalid) -> Reason {
    let errors: Vec<String> = invalid.errors.iter().map(ToString::to_string).collect();
    let errors = errors.join("; ");
    Reason::new(ReasonCode::Invalid, format!("invalid: {errors}")).with("errors", errors)
}

/// The trust of the script `file` with the current hash `sha` and its grants.
fn trust_of(store: &trust::Store, vault: &str, file: &str, sha: &str) -> (Trust, Vec<String>) {
    match store.entry(vault, file) {
        None => (Trust::Untrusted, Vec::new()),
        Some(entry) if entry.sha256.eq_ignore_ascii_case(sha) => {
            (Trust::Trusted, entry.grants.clone())
        }
        Some(_) => (Trust::Changed, Vec::new()),
    }
}

/// Whether the trust of the script `file` with the current hash `sha` includes the trigger.
fn trigger_trusted(store: &trust::Store, vault: &str, file: &str, sha: &str) -> bool {
    store
        .entry(vault, file)
        .is_some_and(|entry| entry.trigger && entry.sha256.eq_ignore_ascii_case(sha))
}

/// The trust of one script as `info` needs it.
struct TrustOf {
    trust: Trust,
    grants: Vec<String>,
    trigger: bool,
}

fn info(
    file: String,
    read: Read,
    trust_of: TrustOf,
    vault: &trigger::VaultFacts<'_>,
    host: &Host,
    path: Option<&OsStr>,
) -> ScriptInfo {
    let Read {
        sha256,
        frontmatter,
        loaded,
    } = read;
    let TrustOf {
        trust,
        grants,
        trigger: trigger_trusted,
    } = trust_of;
    let loaded = &loaded;
    let check = trigger::check(loaded, trust, trigger_trusted, vault, host, path);
    let grant_tools = loaded
        .as_ref()
        .map_or_else(|_| Vec::new(), |s| grant_tools(&s.tools));
    // With every grant given, what is left is what no grant changes.
    let blocked = runnable(loaded, &grant_tools, host, path).err();
    let (runnable, reason) = match runnable(loaded, &grants, host, path) {
        Ok(()) => (true, None),
        Err(reason) => (false, Some(reason)),
    };
    match loaded {
        Ok(s) => ScriptInfo {
            file,
            name: s.name.clone(),
            description: s.description.clone(),
            harness: Some(s.harness.clone()),
            model: s.model.clone(),
            output: Some(target_name(s.output.target)),
            output_path: s.output.path.clone(),
            tools: s.tools.clone(),
            inputs: s
                .inputs
                .iter()
                .map(|(name, input)| InputInfo {
                    name: name.clone(),
                    description: input.description.clone(),
                    default: input.default.clone(),
                    required: input.required,
                })
                .collect(),
            triggers: serde_json::to_value(&s.triggers).unwrap_or_default(),
            prompt: s.prompt.clone(),
            frontmatter,
            sha256,
            blocked,
            grant_tools,
            uses_selection: uses_selection(s),
            valid: true,
            validation: None,
            issues: Vec::new(),
            runnable,
            reason,
            trust,
            grants,
            trigger_active: !check.watch.is_empty() && check.reason.is_none(),
            watch: check.watch,
            ignored_triggers: check.ignored,
            trigger_trusted,
            trigger_reason: check.reason,
        },
        Err(invalid) => ScriptInfo {
            file,
            name: invalid.name.clone(),
            description: None,
            harness: invalid.harness.clone(),
            model: None,
            output: None,
            output_path: None,
            tools: Vec::new(),
            inputs: Vec::new(),
            triggers: serde_json::Value::Array(Vec::new()),
            prompt: String::new(),
            frontmatter,
            sha256,
            blocked,
            grant_tools,
            uses_selection: false,
            valid: false,
            validation: Some(validation(invalid)),
            issues: invalid
                .errors
                .iter()
                .map(|e| IssueInfo {
                    key: e.key.clone(),
                    reason: e.reason.clone(),
                })
                .collect(),
            runnable,
            reason,
            trust,
            grants,
            trigger_active: !check.watch.is_empty() && check.reason.is_none(),
            watch: check.watch,
            ignored_triggers: check.ignored,
            trigger_trusted,
            trigger_reason: check.reason,
        },
    }
}

/// The scripts of `<vault>/.agents/scripts/`, in the order of their file names. `store_dir` holds
/// the trust store; `path` is the `PATH` the harness programs are looked up in.
#[cfg(test)]
pub fn list(
    vault: &Path,
    store_dir: &Path,
    host: &Host,
    path: Option<&OsStr>,
) -> Result<Vec<ScriptInfo>, String> {
    list_with(vault, store_dir, host, path, &trigger::Config::default())
}

/// [`list`] with the trigger settings `config`.
pub fn list_with(
    vault: &Path,
    store_dir: &Path,
    host: &Host,
    path: Option<&OsStr>,
    config: &trigger::Config,
) -> Result<Vec<ScriptInfo>, String> {
    let folder = scripts_dir(vault);
    let scanned = dir::scan(&folder).map_err(|e| format!("{}: {e}", folder.display()))?;
    if scanned.is_empty() {
        return Ok(Vec::new());
    }
    let key = vault_key(vault)?;
    let store = trust::read(store_dir).unwrap_or_else(|e| {
        log::warn!("agent scripts: the trust store cannot be read: {e}");
        trust::Store::default()
    });
    let facts = trigger::VaultFacts {
        git: git2::Repository::open(vault).is_ok(),
        config,
    };
    let mut out = Vec::new();
    for loaded in scanned {
        let file = match &loaded {
            Ok(s) => s.file.clone(),
            Err(i) => i.file.clone(),
        };
        let Some(name) = file.file_name().and_then(OsStr::to_str) else {
            continue;
        };
        let rel = format!("{}/{name}", dir::PROJECT_SCRIPTS);
        // A link out of the folder is not a script of the vault.
        let Ok(path_of) = script_path(vault, &rel) else {
            continue;
        };
        // One read gives the hash and what is shown, so the trust dialog shows what it trusts.
        let read = match read_script(&path_of) {
            Ok(read) => read,
            Err(e) => {
                log::warn!("agent scripts: {e}");
                continue;
            }
        };
        let (trust, grants) = trust_of(&store, &key, &rel, &read.sha256);
        let trigger = trigger_trusted(&store, &key, &rel, &read.sha256);
        let of = TrustOf {
            trust,
            grants,
            trigger,
        };
        out.push(info(rel, read, of, &facts, host, path));
    }
    Ok(out)
}

/// Trusts the script `file` with the granted tool entries `grants`, only while its content still
/// has the hash `sha256` that the trust dialog showed. A grant must be a tool entry of the script
/// that needs one.
#[cfg(test)]
pub fn trust(
    vault: &Path,
    store_dir: &Path,
    file: &str,
    sha256: &str,
    grants: Vec<String>,
) -> Result<(), String> {
    trust_with(vault, store_dir, file, sha256, grants, false)
}

/// [`trust`], and with `trigger` also the folder trigger (the statement of the trust dialog, #299):
/// the files its `watch` entries match now are recorded as handled, so only files that arrive
/// later run it.
pub fn trust_with(
    vault: &Path,
    store_dir: &Path,
    file: &str,
    sha256: &str,
    grants: Vec<String>,
    trigger: bool,
) -> Result<(), String> {
    let path = script_path(vault, file)?;
    let Read {
        sha256: sha,
        loaded,
        ..
    } = read_script(&path)?;
    if !sha.eq_ignore_ascii_case(sha256) {
        return Err(format!(
            "{file} changed since it was shown: read it again before trusting it"
        ));
    }
    let script = loaded.map_err(|invalid| format!("{file}: {}", validation(&invalid)))?;
    let mut granted: Vec<String> = Vec::new();
    for grant in grants {
        if !script.tools.contains(&grant) || !needs_grant(&grant) {
            return Err(format!(
                "{file}: {grant:?} is no tool of the script that needs a grant"
            ));
        }
        if !granted.contains(&grant) {
            granted.push(grant);
        }
    }
    let watch = trigger::watch_entries(&serde_json::to_value(&script.triggers).unwrap_or_default());
    let trigger = trigger && !watch.watch.is_empty();
    let key = vault_key(vault)?;
    if trigger {
        // before the trust: no run can start for a file that was there when the user trusted
        trigger::record_present(vault, store_dir, &key, file, &watch.watch)?;
    }
    let mut store = trust::read(store_dir)?;
    store.set(
        &key,
        file,
        trust::Entry {
            sha256: sha,
            grants: granted,
            trigger,
        },
    );
    trust::write(store_dir, &store)
}

/// What a run gets besides the script.
#[derive(Debug, Clone, Default)]
pub struct RunArgs {
    /// `{file}`, relative to the vault root.
    pub file: Option<String>,
    pub selection: Option<String>,
    pub inputs: BTreeMap<String, String>,
}

/// Runs the trusted script `file` in the vault root and returns when it ended; setting `cancel`
/// stops it. An untrusted or changed script, and one that cannot run, is refused before anything
/// starts.
pub fn run(
    vault: &Path,
    store_dir: &Path,
    host: &Host,
    path: Option<&OsStr>,
    file: &str,
    args: RunArgs,
    cancel: &AtomicBool,
) -> RunResult {
    let prepared = (|| {
        let script = script_path(vault, file)?;
        let Read {
            sha256: sha,
            loaded,
            ..
        } = read_script(&script)?;
        let store = trust::read(store_dir)?;
        let target = loaded.as_ref().ok().map(|s| target_name(s.output.target));
        Ok::<_, String>((script, sha, loaded, store, target))
    })();
    let (script, sha, loaded, store, target) = match prepared {
        Ok(prepared) => prepared,
        Err(e) => return refused(e, None),
    };
    let key = match vault_key(vault) {
        Ok(key) => key,
        Err(e) => return refused(e, target),
    };
    let grants = match trust_of(&store, &key, file, &sha) {
        (Trust::Untrusted, _) => {
            let reason = Reason::new(ReasonCode::FileNotTrusted, format!("{file} is not trusted"));
            return refused(reason.with("file", file), target);
        }
        (Trust::Changed, _) => {
            let reason = Reason::new(
                ReasonCode::FileChanged,
                format!("{file} changed since it was trusted: trust it again"),
            );
            return refused(reason.with("file", file), target);
        }
        (Trust::Trusted, grants) => grants,
    };
    if let Err(reason) = runnable(&loaded, &grants, host, path) {
        return refused(reason, target);
    }
    let request = Request {
        script: script.to_string_lossy().into_owned(),
        dir: vault.to_owned(),
        file: args.file,
        selection: args.selection,
        inputs: args.inputs,
        // The runner reads the file once more and refuses any other content.
        expect_sha256: Some(sha),
        triggered: false,
        event: None,
        // The harness and the runner's `git` are found where `runnable` looked.
        path: path.map(OsStr::to_owned),
    };
    let outcome = runner::run(&request, host, cancel);
    RunResult {
        status: outcome.record.status.as_str(),
        reason: outcome.reason.map(runner_reason),
        text: outcome.record.text,
        changed_files: outcome.record.changed_files,
        output_error: outcome.record.output_error,
        target,
    }
}

/// What the runner and the registry answer when the script runs elsewhere.
const BUSY: &str = "a run of this script is already running";

/// The reason of a run of the runner library.
fn runner_reason(text: String) -> Reason {
    if text == BUSY {
        Reason::new(ReasonCode::AlreadyRunning, text)
    } else {
        Reason::other(text)
    }
}

type RunKey = (String, String);

/// The running runs by vault and script, manual and triggered: one at a time per script.
#[derive(Clone, Default)]
pub struct Runs(Arc<Mutex<HashMap<RunKey, Arc<AtomicBool>>>>);

impl Runs {
    /// Registers a run of `file` in `vault`; one at a time per script.
    pub fn start(&self, vault: &str, file: &str) -> Result<RunSlot, Reason> {
        let key = (vault.to_owned(), file.to_owned());
        let mut runs = self.0.lock().unwrap();
        if runs.contains_key(&key) {
            return Err(Reason::new(ReasonCode::AlreadyRunning, BUSY));
        }
        let cancel = Arc::new(AtomicBool::new(false));
        runs.insert(key.clone(), cancel.clone());
        Ok(RunSlot {
            runs: self.0.clone(),
            key,
            cancel,
        })
    }

    /// Whether a run of `file` in `vault` is registered.
    pub fn running(&self, vault: &str, file: &str) -> bool {
        self.0
            .lock()
            .unwrap()
            .contains_key(&(vault.to_owned(), file.to_owned()))
    }
}

/// The managed state: the running runs by vault and script, the lock of the trust store and the
/// folder triggers of the open vault.
#[derive(Default)]
pub struct Scripts {
    runs: Runs,
    trust: Mutex<()>,
    triggers: Mutex<Option<Arc<trigger::Engine>>>,
}

/// A registered run; dropping it removes it from the registry.
pub struct RunSlot {
    runs: Arc<Mutex<HashMap<RunKey, Arc<AtomicBool>>>>,
    key: RunKey,
    cancel: Arc<AtomicBool>,
}

impl RunSlot {
    pub fn cancel(&self) -> &AtomicBool {
        &self.cancel
    }
}

impl Drop for RunSlot {
    fn drop(&mut self) {
        self.runs.lock().unwrap().remove(&self.key);
    }
}

impl Scripts {
    /// Registers a run of `file` in `vault`; one at a time per script.
    pub fn start(&self, vault: &str, file: &str) -> Result<RunSlot, Reason> {
        self.runs.start(vault, file)
    }

    /// The registry the folder triggers share with the manual runs.
    pub fn runs(&self) -> Runs {
        self.runs.clone()
    }

    /// Stops the run of `file` in `vault`; false when none is running.
    pub fn stop(&self, vault: &str, file: &str) -> bool {
        let runs = self.runs.0.lock().unwrap();
        match runs.get(&(vault.to_owned(), file.to_owned())) {
            Some(cancel) => {
                cancel.store(true, Ordering::SeqCst);
                true
            }
            None => false,
        }
    }

    /// Stops every run; the app exits.
    pub fn stop_all(&self) {
        for cancel in self.runs.0.lock().unwrap().values() {
            cancel.store(true, Ordering::SeqCst);
        }
    }
}

fn store_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// The directory of `settings.json`.
fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

/// The scripts of the open vault with their trust and whether they can run.
#[tauri::command]
pub async fn scripts_list(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<ScriptInfo>, CommandError> {
    let vault = crate::commands::files::vault_root_of(&state)?;
    let store = store_dir(&app)?;
    let config = trigger::Config::read(&config_dir(&app)?);
    crate::command_error::blocking(move || {
        list_with(
            &vault,
            &store,
            &nixe_host(),
            login_path().as_deref(),
            &config,
        )
    })
    .await
}

/// The native question before a script of the vault is trusted.
async fn confirm_trust(app: &AppHandle, file: &str, grants: &[String], trigger: bool) -> bool {
    let german = crate::commands::access::german(app);
    let mut lines = vec![file.to_string()];
    if !grants.is_empty() {
        let label = if german { "Rechte" } else { "Grants" };
        lines.push(format!("{label}: {}", grants.join(", ")));
    }
    if trigger {
        lines.push(
            if german {
                "Läuft auch von selbst, wenn Dateien eintreffen."
            } else {
                "Also runs by itself when files arrive."
            }
            .to_string(),
        );
    }
    let (title, text, ok) = if german {
        (
            "Skript vertrauen",
            "Dieses Skript des Vaults darf mit deinen Rechten laufen:",
            "Vertrauen",
        )
    } else {
        (
            "Trust script",
            "This script of the vault may run with your rights:",
            "Trust",
        )
    };
    let message = format!("{text}\n\n{}", lines.join("\n"));
    crate::commands::access::confirm(app, title, message, ok).await
}

/// Trusts the script `file` of the open vault as the dialog showed it (`sha256`) with `grants`;
/// `trigger` is the statement that it then runs when files arrive (#299). The core asks natively:
/// a trusted script runs an agent with the rights of the user.
#[tauri::command]
pub async fn script_trust(
    app: AppHandle,
    state: State<'_, AppState>,
    scripts: State<'_, Scripts>,
    file: String,
    sha256: String,
    grants: Vec<String>,
    trigger: Option<bool>,
) -> Result<(), CommandError> {
    let vault = crate::commands::files::vault_root_of(&state)?;
    let store = store_dir(&app)?;
    if !confirm_trust(&app, &file, &grants, trigger.unwrap_or(false)).await {
        return Err(CommandError::coded(
            crate::command_error::ErrorCode::Cancelled,
            "the script was not trusted",
        ));
    }
    let _lock = scripts.trust.lock().unwrap();
    (trust_with(
        &vault,
        &store,
        &file,
        &sha256,
        grants,
        trigger.unwrap_or(false),
    ))
    .map_err(CommandError::from)
}

/// Runs the trusted script `file` of the open vault off the UI thread; `script_stop` ends it.
#[tauri::command]
pub async fn script_run(
    app: AppHandle,
    state: State<'_, AppState>,
    scripts: State<'_, Scripts>,
    file: String,
    file_arg: Option<String>,
    selection: Option<String>,
    inputs: Option<BTreeMap<String, String>>,
) -> Result<RunResult, CommandError> {
    let vault = crate::commands::files::vault_root_of(&state)?;
    let store = store_dir(&app)?;
    let slot = match scripts.start(&vault_key(&vault)?, &file) {
        Ok(slot) => slot,
        Err(e) => return Ok(refused(e, None)),
    };
    let args = RunArgs {
        file: file_arg,
        selection,
        inputs: inputs.unwrap_or_default(),
    };
    (tauri::async_runtime::spawn_blocking(move || {
        run(
            &vault,
            &store,
            &nixe_host(),
            login_path().as_deref(),
            &file,
            args,
            slot.cancel(),
        )
    })
    .await
    .map_err(|e| e.to_string()))
    .map_err(CommandError::from)
}

/// Stops the running run of the script `file` of the open vault; false when none runs.
#[tauri::command]
pub fn script_stop(
    state: State<'_, AppState>,
    scripts: State<'_, Scripts>,
    file: String,
) -> Result<bool, CommandError> {
    let vault = crate::commands::files::vault_root_of(&state)?;
    Ok(scripts.stop(&vault_key(&vault)?, &file))
}

#[cfg(test)]
mod tests;
