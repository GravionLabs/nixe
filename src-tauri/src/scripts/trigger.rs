//! Folder triggers (#299, ADR 0011 "Folder trigger"): a trusted script with
//! `triggers: [{ watch: "<folder or glob>" }]` runs once per new file of that folder while Nixe is
//! open, in the triggered mode of the runner (poimen ADR 0020), on a temporary Git worktree of a new
//! review branch, never in the notes.
//!
//! [`Engine`] holds the state of one vault: the files waiting for the debounce, per script the
//! queue and the running file, and the offered list. The watcher of the vault hands it the changed
//! paths ([`Engine::notice`]); a ticker calls [`Engine::tick`] every second. The clock is injected,
//! so the debounce and the daily limit are tested without waiting.
//!
//! The handled files and the starts of the last 24 hours are kept in `scripts-handled.json` in
//! the app data directory, per vault and script.

use crate::command_error::CommandError;
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use agent_scripts::dir::Loaded;
use agent_scripts::format::Target;
use agent_scripts::run::{self as runner, Host, Request, Status};
use git2::{BranchType, Repository, Signature, StatusOptions, WorktreeAddOptions};
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::{
    grant_tools, nixe_host, read_script, runnable, script_path, sha256_hex, tool_name,
    uses_selection, vault_key, Runs, Scripts, Trust,
};
use crate::vault::resolve::is_markdown_path;
use crate::AppState;

/// The file of the handled files in the app data directory.
pub const HANDLED_FILE: &str = "scripts-handled.json";
/// The event to the frontend for every state of a file of a trigger.
pub const TRIGGER_EVENT: &str = "script-trigger";
/// A file is taken when it has not changed for this long.
pub const DEBOUNCE_MS: i64 = 5_000;
/// The window of the daily limit.
pub const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// Triggered runs per script in 24 hours unless `scriptTriggerRunsPerDay` says otherwise.
pub const DEFAULT_RUNS_PER_DAY: u32 = 24;
const MIN_RUNS_PER_DAY: u32 = 1;
const MAX_RUNS_PER_DAY: u32 = 96;
/// The review branch prefix unless `reviewBranchPrefix` says otherwise.
pub const DEFAULT_PREFIX: &str = "claude/";
/// The temporary worktrees, below the app data directory.
const RUNS_DIR: &str = "script-runs";
/// The worktrees of triggered runs have names that start so.
const WORKTREE_PREFIX: &str = "nixe-script-";
/// How far back the commit that accepted a review of the script is looked for.
const ACCEPT_WALK: usize = 500;
/// What the runner and the registry answer when the script runs elsewhere.
const BUSY: &str = "a run of this script is already running";
/// A handled store larger than this is not read: it is not one the app wrote.
const MAX_BYTES: u64 = 16 * 1024 * 1024;

/// The settings of the triggers in `settings.json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    /// `scriptTriggersEnabled`: false switches every folder trigger off.
    pub enabled: bool,
    /// `scriptTriggerRunsPerDay`, clamped to 1 to 96.
    pub runs_per_day: u32,
    /// `reviewBranchPrefix`; empty means no trigger runs.
    pub prefix: String,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            enabled: true,
            runs_per_day: DEFAULT_RUNS_PER_DAY,
            prefix: DEFAULT_PREFIX.into(),
        }
    }
}

impl Config {
    /// The settings of the text of `settings.json`; a missing or damaged file gives the defaults.
    pub fn from_settings(text: Option<&str>) -> Config {
        let value: serde_json::Value = text
            .and_then(|t| serde_json::from_str(t).ok())
            .unwrap_or_default();
        let defaults = Config::default();
        Config {
            enabled: value
                .get("scriptTriggersEnabled")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(defaults.enabled),
            runs_per_day: value
                .get("scriptTriggerRunsPerDay")
                .and_then(serde_json::Value::as_f64)
                .filter(|n| n.is_finite())
                .map_or(defaults.runs_per_day, |n| {
                    n.round()
                        .clamp(f64::from(MIN_RUNS_PER_DAY), f64::from(MAX_RUNS_PER_DAY))
                        as u32
                }),
            prefix: value
                .get("reviewBranchPrefix")
                .and_then(serde_json::Value::as_str)
                .map_or(defaults.prefix, str::to_owned),
        }
    }

    /// The settings of `settings.json` in `config_dir`.
    pub fn read(config_dir: &Path) -> Config {
        let text = crate::settings::read_settings(config_dir).unwrap_or_else(|e| {
            log::warn!("folder triggers: {e}");
            None
        });
        Config::from_settings(text.as_deref())
    }
}

/// The `triggers` of a script as Nixe reads them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WatchEntries {
    /// The folders or globs, as written.
    pub watch: Vec<String>,
    /// The entries Nixe does not run, each with why.
    pub ignored: Vec<String>,
}

/// Reads the `watch` entries of `triggers` (a JSON array); `schedule` entries are poimen's.
pub fn watch_entries(triggers: &serde_json::Value) -> WatchEntries {
    let mut out = WatchEntries::default();
    for entry in triggers.as_array().into_iter().flatten() {
        match (entry.get("watch"), entry.get("schedule")) {
            (Some(serde_json::Value::String(watch)), _) => out.watch.push(watch.clone()),
            (Some(other), _) => out
                .ignored
                .push(format!("watch {other}: must be a folder or a glob")),
            (None, Some(schedule)) => out.ignored.push(format!(
                "schedule {schedule}: schedules run in poimen, not in Nixe"
            )),
            (None, None) => out
                .ignored
                .push(format!("{entry}: Nixe knows only watch entries")),
        }
    }
    out
}

/// The matcher of the `watch` entries: each is a folder or a glob relative to the vault root, and
/// its subfolders are included.
pub fn matcher(watch: &[String]) -> Result<GlobSet, String> {
    let mut set = GlobSetBuilder::new();
    for entry in watch {
        let trimmed = entry.trim();
        let trimmed = trimmed.strip_prefix("./").unwrap_or(trimmed);
        let trimmed = trimmed.trim_end_matches('/');
        let bad = |why: &str| Err(format!("watch {entry:?}: {why}"));
        if trimmed.is_empty() || trimmed == "." {
            return bad("name a folder of the vault, not the vault root");
        }
        if trimmed.starts_with('/') || trimmed.contains('\\') || trimmed.contains(':') {
            return bad("must be relative to the vault root");
        }
        if trimmed.split('/').any(|c| c == ".." || c == ".") {
            return bad("must stay inside the vault");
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
                .map_err(|e| format!("watch {entry:?}: {e}"))?;
            set.add(built);
        }
    }
    set.build().map_err(|e| e.to_string())
}

/// Whether a vault-relative path can be the input of a trigger: no hidden part (`.git`,
/// `.agents`, …) and no temp file of the app.
fn candidate(rel: &str) -> bool {
    !rel.is_empty()
        && !rel.ends_with(".nixe-tmp")
        && rel.split('/').all(|c| !c.is_empty() && !c.starts_with('.'))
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
    pub ignored: Vec<String>,
    /// Why it does not trigger; `None` when it does, or when it has no `watch` entry.
    pub reason: Option<String>,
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
    let reason = if let Err(e) = matcher(&watch) {
        Some(e)
    } else if script.output.target == Target::Replace {
        Some("the output replace needs a selection, which a triggered run does not have".into())
    } else if uses_selection(script) {
        Some("it uses {selection}, which a triggered run does not have".into())
    } else if let Some((name, _)) = required {
        Some(format!(
            "the input {name} is required and has no default, and nobody can give it to a triggered run"
        ))
    } else if script.output.target == Target::Show && !has_writer {
        Some("the output show without Edit or Write: the result of a triggered run would reach nobody".into())
    } else if !vault.git {
        Some("the vault is no Git repository, so there is no review branch to run on".into())
    } else if vault.config.prefix.is_empty() {
        Some("the review branch prefix is empty in the settings".into())
    } else if !vault.config.enabled {
        Some("folder triggers are switched off in the settings".into())
    } else {
        match trust {
            Trust::Untrusted => Some("the script is not trusted".into()),
            Trust::Changed => Some("the script changed since it was trusted: trust it again".into()),
            Trust::Trusted if !trigger_trusted => Some(
                "trusted without the trigger: trust it again with the statement that it runs when files arrive".into(),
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

// ----- handled files -----

/// One handled file: its run ended `ok`, or it was there when the trigger was trusted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Handled {
    pub path: String,
    pub sha256: String,
}

/// What is kept per vault and script.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScriptRecord {
    #[serde(default)]
    pub handled: Vec<Handled>,
    /// The starts of triggered runs (ms since the epoch) of the last 24 hours.
    #[serde(default)]
    pub starts: Vec<i64>,
}

/// The whole store: vault path → script path → record.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandledStore {
    #[serde(default)]
    pub vaults: BTreeMap<String, BTreeMap<String, ScriptRecord>>,
}

impl HandledStore {
    fn record(&self, vault: &str, script: &str) -> Option<&ScriptRecord> {
        self.vaults.get(vault)?.get(script)
    }

    fn record_mut(&mut self, vault: &str, script: &str) -> &mut ScriptRecord {
        self.vaults
            .entry(vault.to_owned())
            .or_default()
            .entry(script.to_owned())
            .or_default()
    }

    /// Whether the script handled `path` with this content.
    pub fn handled(&self, vault: &str, script: &str, path: &str, sha256: &str) -> bool {
        self.record(vault, script).is_some_and(|r| {
            r.handled
                .iter()
                .any(|h| h.path == path && h.sha256.eq_ignore_ascii_case(sha256))
        })
    }

    fn add_handled(&mut self, vault: &str, script: &str, path: &str, sha256: &str) {
        let record = self.record_mut(vault, script);
        // one entry per path: the content it last handled
        record.handled.retain(|h| h.path != path);
        record.handled.push(Handled {
            path: path.to_owned(),
            sha256: sha256.to_owned(),
        });
    }

    /// The starts of the script in the 24 hours up to `now`.
    pub fn starts(&self, vault: &str, script: &str, now: i64) -> usize {
        self.record(vault, script).map_or(0, |r| {
            r.starts.iter().filter(|t| now - **t < DAY_MS).count()
        })
    }
}

/// One writer of the handled store at a time: the engine and the trust command.
static HANDLED_LOCK: Mutex<()> = Mutex::new(());

/// Reads the store of `dir`; a missing file is an empty store, a damaged one an error.
pub fn read_handled(dir: &Path) -> Result<HandledStore, String> {
    let path = dir.join(HANDLED_FILE);
    match fs::metadata(&path) {
        Ok(m) if m.len() > MAX_BYTES => return Err(format!("{}: too large", path.display())),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(HandledStore::default()),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
}

/// Replaces the store of `dir` atomically (a temp file in the same folder, then a rename).
fn write_handled(dir: &Path, store: &HandledStore) -> Result<(), String> {
    let content = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let target = dir.join(HANDLED_FILE);
    let tmp = dir.join(format!(".{HANDLED_FILE}.nixe-tmp"));
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&tmp, &target)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {e}", target.display())
    })
}

/// Reads, changes and writes the store of `dir` under the lock.
fn update_handled(dir: &Path, change: impl FnOnce(&mut HandledStore)) -> Result<(), String> {
    let _lock = HANDLED_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut store = read_handled(dir)?;
    change(&mut store);
    write_handled(dir, &store)
}

/// The files below `vault` (relative, `/`-separated) that `watch` matches and can be an input.
fn matching_files(vault: &Path, matcher: &GlobSet) -> Vec<String> {
    fn walk(dir: &Path, rel: &str, matcher: &GlobSet, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let path = if rel.is_empty() {
                name
            } else {
                format!("{rel}/{name}")
            };
            if !candidate(&path) {
                continue;
            }
            // links are not followed: they may lead out of the vault
            match entry.file_type() {
                Ok(t) if t.is_dir() => walk(&entry.path(), &path, matcher, out),
                Ok(t) if t.is_file() && matcher.is_match(&path) => out.push(path),
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    walk(vault, "", matcher, &mut out);
    out
}

fn file_sha(vault: &Path, rel: &str) -> Option<String> {
    let path = vault.join(rel);
    let meta = fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() {
        return None;
    }
    fs::read(&path).ok().map(|bytes| sha256_hex(&bytes))
}

/// Records the files `watch` matches now as handled by `script` (trusting a trigger).
pub fn record_present(
    vault: &Path,
    store_dir: &Path,
    key: &str,
    script: &str,
    watch: &[String],
) -> Result<(), String> {
    let Ok(matcher) = matcher(watch) else {
        return Ok(());
    };
    let present: Vec<(String, String)> = matching_files(vault, &matcher)
        .into_iter()
        .filter_map(|rel| file_sha(vault, &rel).map(|sha| (rel, sha)))
        .collect();
    update_handled(store_dir, |store| {
        for (rel, sha) in &present {
            store.add_handled(key, script, rel, sha);
        }
    })
}

/// Whether `path` with the content `sha256` reached `HEAD` with a commit that accepted a review of
/// a branch of the script `name` (also when a sync brought that commit).
fn accepted_from_review(vault: &Path, prefix: &str, name: &str, path: &str, sha256: &str) -> bool {
    let Ok(repo) = Repository::open(vault) else {
        return false;
    };
    let Ok(mut walk) = repo.revwalk() else {
        return false;
    };
    if walk.push_head().is_err() {
        return false;
    }
    let marker = format!("review: accept changes from {prefix}script-{name}-");
    for oid in walk.take(ACCEPT_WALK).flatten() {
        let Ok(commit) = repo.find_commit(oid) else {
            continue;
        };
        let summary = commit.summary().ok().flatten().unwrap_or("");
        // `script-a-` must not match a branch of the script `a-b`: only the time follows
        let ours = summary.strip_prefix(&marker).is_some_and(|rest| {
            !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit() || c == '-')
        });
        if !ours {
            continue;
        }
        let blob = commit
            .tree()
            .ok()
            .and_then(|tree| tree.get_path(Path::new(path)).ok())
            .and_then(|entry| repo.find_blob(entry.id()).ok());
        if blob.is_some_and(|b| sha256_hex(b.content()).eq_ignore_ascii_case(sha256)) {
            return true;
        }
    }
    false
}

// ----- the engine -----

/// The state of a file of a trigger, as the `script-trigger` event names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FileState {
    Queued,
    Running,
    Done,
    Failed,
    Offered,
}

/// The payload of the `script-trigger` event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerEvent {
    /// The vault-relative path of the script.
    pub script: String,
    /// The vault-relative path of the file.
    pub file: String,
    pub state: FileState,
    pub reason: Option<String>,
    /// The review branch of a run that changed notes.
    pub branch: Option<String>,
}

/// A file that waits until the user chooses it (`script_trigger_run_offered`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offered {
    pub script: String,
    pub file: String,
    pub reason: String,
}

/// Milliseconds since the Unix epoch.
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;
/// Where the events go.
pub type Emit = Arc<dyn Fn(&TriggerEvent) + Send + Sync>;

/// The system clock.
pub fn system_clock() -> Clock {
    Arc::new(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
    })
}

/// What an engine works with.
#[derive(Clone)]
pub struct Context {
    pub vault: PathBuf,
    /// The app data directory: trust store, handled store, temporary worktrees.
    pub data_dir: PathBuf,
    /// The directory of `settings.json`.
    pub config_dir: PathBuf,
    pub host: Host,
    /// The `PATH` the harness programs are looked up in.
    pub path: Option<OsString>,
    /// The registry shared with the manual runs.
    pub runs: Runs,
    pub clock: Clock,
    pub emit: Emit,
}

/// A script that triggers now.
#[derive(Debug, Clone)]
struct Trigger {
    file: String,
    name: String,
    sha256: String,
    matcher: GlobSet,
}

#[derive(Default)]
struct Slot {
    /// The files waiting, in order.
    queue: VecDeque<String>,
    /// The file of the triggered run that goes on.
    running: Option<String>,
    /// Files that appeared or changed while a run of the script went on: offered after it.
    tainted: BTreeSet<String>,
}

#[derive(Default)]
struct EngineState {
    /// Changed files and when they last changed.
    pending: BTreeMap<String, i64>,
    /// By script file.
    slots: HashMap<String, Slot>,
    offered: Vec<Offered>,
    triggers: Vec<Trigger>,
    /// The settings switched the triggers on when last looked.
    enabled: bool,
}

/// The folder triggers of one vault.
pub struct Engine {
    ctx: Context,
    key: String,
    state: Mutex<EngineState>,
}

/// How a triggered run ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ended {
    /// `ok`, `error`, `failed`, `timeout`, `cancelled` or `refused`.
    pub status: &'static str,
    pub reason: Option<String>,
    /// The review branch; `None` when the run did not end `ok` or changed no note.
    pub branch: Option<String>,
    /// Files the run changed that are no notes: not committed.
    pub dropped_files: Vec<String>,
    /// The SHA-256 of the input as it was copied in.
    pub input_sha256: Option<String>,
    /// Refused because the script runs elsewhere: the file keeps waiting.
    pub busy: bool,
}

impl Ended {
    fn refused(reason: impl Into<String>) -> Ended {
        let reason = reason.into();
        Ended {
            status: Status::Refused.as_str(),
            busy: reason == BUSY,
            reason: Some(reason),
            branch: None,
            dropped_files: Vec::new(),
            input_sha256: None,
        }
    }
}

impl Engine {
    /// The engine of `ctx.vault`. Files the triggers match that are new now arrived while Nixe was
    /// closed: they are offered, nothing runs.
    pub fn open(ctx: Context) -> Result<Arc<Engine>, String> {
        let key = vault_key(&ctx.vault)?;
        let engine = Arc::new(Engine {
            ctx,
            key,
            state: Mutex::new(EngineState::default()),
        });
        engine.clean_stale_worktrees();
        let config = Config::read(&engine.ctx.config_dir);
        let mut st = engine.lock();
        st.enabled = config.enabled;
        if config.enabled {
            st.triggers = engine.load_triggers(&config);
            engine.offer_new(&mut st, "it arrived while Nixe was closed");
        }
        drop(st);
        Ok(engine)
    }

    pub fn vault_key(&self) -> &str {
        &self.key
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, EngineState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn now(&self) -> i64 {
        (self.ctx.clock)()
    }

    fn emit(
        &self,
        script: &str,
        file: &str,
        state: FileState,
        reason: Option<String>,
        branch: Option<String>,
    ) {
        (self.ctx.emit)(&TriggerEvent {
            script: script.to_owned(),
            file: file.to_owned(),
            state,
            reason,
            branch,
        });
    }

    /// The scripts that trigger now.
    fn load_triggers(&self, config: &Config) -> Vec<Trigger> {
        let listed = super::list_with(
            &self.ctx.vault,
            &self.ctx.data_dir,
            &self.ctx.host,
            self.ctx.path.as_deref(),
            config,
        );
        let listed = match listed {
            Ok(listed) => listed,
            Err(e) => {
                log::warn!("folder triggers: {e}");
                return Vec::new();
            }
        };
        listed
            .into_iter()
            .filter(|s| s.trigger_active)
            .filter_map(|s| {
                Some(Trigger {
                    matcher: matcher(&s.watch).ok()?,
                    file: s.file,
                    name: s.name,
                    sha256: s.sha256,
                })
            })
            .collect()
    }

    fn handled_store(&self) -> Option<HandledStore> {
        match read_handled(&self.ctx.data_dir) {
            Ok(store) => Some(store),
            Err(e) => {
                // without the store nothing is known to be new, so nothing runs
                log::warn!("folder triggers: {e}");
                None
            }
        }
    }

    fn busy(&self, slot: Option<&Slot>, script: &str) -> bool {
        slot.is_some_and(|s| s.running.is_some()) || self.ctx.runs.running(&self.key, script)
    }

    /// Puts `file` on the offered list of `script`, once.
    fn offer(&self, st: &mut EngineState, script: &str, file: &str, reason: &str) {
        if st
            .offered
            .iter()
            .any(|o| o.script == script && o.file == file)
        {
            return;
        }
        st.offered.push(Offered {
            script: script.to_owned(),
            file: file.to_owned(),
            reason: reason.to_owned(),
        });
        self.emit(
            script,
            file,
            FileState::Offered,
            Some(reason.to_owned()),
            None,
        );
    }

    /// Offers every matching file that is new for its trigger.
    fn offer_new(&self, st: &mut EngineState, reason: &str) {
        let Some(store) = self.handled_store() else {
            return;
        };
        let triggers = st.triggers.clone();
        for t in &triggers {
            for rel in matching_files(&self.ctx.vault, &t.matcher) {
                let Some(sha) = file_sha(&self.ctx.vault, &rel) else {
                    continue;
                };
                if !store.handled(&self.key, &t.file, &rel, &sha) {
                    self.offer(st, &t.file, &rel, reason);
                }
            }
        }
    }

    /// The watcher saw these paths change (absolute, or relative to the vault root).
    pub fn notice(&self, paths: &[PathBuf]) {
        let now = self.now();
        let mut rels = Vec::new();
        for path in paths {
            let rel = path.strip_prefix(&self.ctx.vault).unwrap_or(path);
            let rel = rel.to_string_lossy().replace('\\', "/");
            if !candidate(&rel) {
                continue;
            }
            let abs = self.ctx.vault.join(&rel);
            if abs.is_dir() {
                // a folder that arrived at once: its files
                let all = GlobSetBuilder::new()
                    .add(globset::Glob::new("**").expect("a valid glob"))
                    .build()
                    .expect("a valid set");
                rels.extend(
                    matching_files(&abs, &all)
                        .into_iter()
                        .map(|inner| format!("{rel}/{inner}")),
                );
            } else {
                rels.push(rel);
            }
        }
        if rels.is_empty() {
            return;
        }
        let mut st = self.lock();
        for rel in rels {
            st.pending.insert(rel.clone(), now);
            let scripts: Vec<String> = st
                .triggers
                .iter()
                .filter(|t| t.matcher.is_match(&rel))
                .map(|t| t.file.clone())
                .collect();
            for script in scripts {
                if self.busy(st.slots.get(&script), &script) {
                    let slot = st.slots.entry(script).or_default();
                    // also a file that already waited: it changed while the script ran
                    slot.queue.retain(|f| f != &rel);
                    slot.tainted.insert(rel.clone());
                }
            }
        }
    }

    /// Takes the files that did not change for [`DEBOUNCE_MS`] and starts what may start.
    pub fn tick(self: &Arc<Self>) {
        let now = self.now();
        let config = Config::read(&self.ctx.config_dir);
        let mut st = self.lock();
        if !config.enabled {
            st.enabled = false;
            st.pending.clear();
            return;
        }
        let ripe: Vec<String> = st
            .pending
            .iter()
            .filter(|(_, t)| now - **t >= DEBOUNCE_MS)
            .map(|(p, _)| p.clone())
            .collect();
        let waiting = st
            .slots
            .values()
            .any(|s| !s.queue.is_empty() || !s.tainted.is_empty());
        let switched_on = !st.enabled;
        if !ripe.is_empty() || waiting || switched_on {
            st.triggers = self.load_triggers(&config);
        }
        if switched_on {
            st.enabled = true;
            st.pending.clear();
            self.offer_new(
                &mut st,
                "it was found when folder triggers were switched on",
            );
            return;
        }
        for path in &ripe {
            st.pending.remove(path);
        }
        self.flush_tainted(&mut st);
        let Some(store) = self.handled_store() else {
            return;
        };
        let triggers = st.triggers.clone();
        for path in &ripe {
            for t in triggers.iter().filter(|t| t.matcher.is_match(path)) {
                self.consider(&mut st, &store, &config, t, path);
            }
        }
        for t in &triggers {
            self.dispatch(&mut st, &store, &config, t, now);
        }
    }

    /// Offers the files that changed while a run of their script went on, once it ended.
    fn flush_tainted(&self, st: &mut EngineState) {
        let Some(store) = self.handled_store() else {
            return;
        };
        let scripts: Vec<String> = st.slots.keys().cloned().collect();
        for script in scripts {
            if self.busy(st.slots.get(&script), &script) {
                continue;
            }
            let tainted = std::mem::take(&mut st.slots.get_mut(&script).expect("listed").tainted);
            for file in tainted {
                let new = file_sha(&self.ctx.vault, &file)
                    .is_some_and(|sha| !store.handled(&self.key, &script, &file, &sha));
                if new {
                    self.offer(st, &script, &file, "it changed while the script ran");
                }
            }
        }
    }

    /// A file of `t` that settled: queued when it is new.
    fn consider(
        &self,
        st: &mut EngineState,
        store: &HandledStore,
        config: &Config,
        t: &Trigger,
        path: &str,
    ) {
        let Some(sha) = file_sha(&self.ctx.vault, path) else {
            return;
        };
        if store.handled(&self.key, &t.file, path, &sha) {
            return;
        }
        if accepted_from_review(&self.ctx.vault, &config.prefix, &t.name, path, &sha) {
            let recorded = update_handled(&self.ctx.data_dir, |s| {
                s.add_handled(&self.key, &t.file, path, &sha);
            });
            if let Err(e) = recorded {
                log::warn!("folder triggers: {e}");
            }
            return;
        }
        if self.busy(st.slots.get(&t.file), &t.file) {
            st.slots
                .entry(t.file.clone())
                .or_default()
                .tainted
                .insert(path.to_owned());
            return;
        }
        let offered = st
            .offered
            .iter()
            .any(|o| o.script == t.file && o.file == path);
        let slot = st.slots.entry(t.file.clone()).or_default();
        if offered || slot.queue.iter().any(|f| f == path) {
            return;
        }
        slot.queue.push_back(path.to_owned());
        self.emit(&t.file, path, FileState::Queued, None, None);
    }

    /// Starts the next file of `t` when no run of it goes on and the daily limit allows it.
    fn dispatch(
        self: &Arc<Self>,
        st: &mut EngineState,
        store: &HandledStore,
        config: &Config,
        t: &Trigger,
        now: i64,
    ) {
        if self.busy(st.slots.get(&t.file), &t.file) {
            return;
        }
        let Some(slot) = st.slots.get_mut(&t.file) else {
            return;
        };
        if slot.queue.is_empty() {
            return;
        }
        if store.starts(&self.key, &t.file, now) >= config.runs_per_day as usize {
            let waiting: Vec<String> = slot.queue.drain(..).collect();
            let reason = format!(
                "the script reached its limit of {} triggered runs in 24 hours",
                config.runs_per_day
            );
            for file in waiting {
                self.offer(st, &t.file, &file, &reason);
            }
            return;
        }
        let file = slot.queue.pop_front().expect("not empty");
        slot.running = Some(file.clone());
        let engine = Arc::clone(self);
        let (trigger, prefix) = (t.clone(), config.prefix.clone());
        std::thread::spawn(move || engine.execute(&trigger, &file, &prefix));
    }

    /// One triggered run of `t` for `file`, on its own thread.
    fn execute(&self, t: &Trigger, file: &str, prefix: &str) {
        let registered = self.ctx.runs.start(&self.key, &t.file);
        let ended = match &registered {
            Ok(slot) => {
                self.emit(&t.file, file, FileState::Running, None, None);
                let now = self.now();
                run_triggered(
                    &self.ctx,
                    &t.file,
                    &t.name,
                    &t.sha256,
                    file,
                    prefix,
                    now,
                    slot.cancel(),
                )
            }
            Err(_) => Ended::refused(BUSY),
        };
        if !ended.busy {
            let now = self.now();
            let counted = update_handled(&self.ctx.data_dir, |s| {
                let record = s.record_mut(&self.key, &t.file);
                record.starts.retain(|t| now - *t < DAY_MS);
                record.starts.push(now);
                if ended.status == Status::Ok.as_str() {
                    if let Some(sha) = &ended.input_sha256 {
                        s.add_handled(&self.key, &t.file, file, sha);
                    }
                }
            });
            if let Err(e) = counted {
                log::warn!("folder triggers: {e}");
            }
        }
        let mut st = self.lock();
        let slot = st.slots.entry(t.file.clone()).or_default();
        slot.running = None;
        if ended.busy {
            // it waits for the run elsewhere and does not count
            slot.queue.push_front(file.to_owned());
        } else if ended.status == Status::Ok.as_str() {
            let reason = (!ended.dropped_files.is_empty()).then(|| {
                format!(
                    "files that are no notes were not committed: {}",
                    ended.dropped_files.join(", ")
                )
            });
            self.emit(&t.file, file, FileState::Done, reason, ended.branch.clone());
        } else {
            let reason = ended
                .reason
                .clone()
                .unwrap_or_else(|| format!("the run ended {}", ended.status));
            self.emit(&t.file, file, FileState::Failed, Some(reason.clone()), None);
            self.offer(&mut st, &t.file, file, &format!("the run failed: {reason}"));
        }
        drop(st);
        drop(registered);
    }

    /// The offered files.
    pub fn offered(&self) -> Vec<Offered> {
        self.lock().offered.clone()
    }

    /// Runs the offered `file` of `script`, which the user chose: it is queued and starts when no
    /// run of the script goes on and the daily limit allows it.
    pub fn run_offered(self: &Arc<Self>, script: &str, file: &str) -> Result<(), String> {
        {
            let mut st = self.lock();
            let Some(at) = st
                .offered
                .iter()
                .position(|o| o.script == script && o.file == file)
            else {
                return Err(format!("{file} is not offered for {script}"));
            };
            if !st.triggers.iter().any(|t| t.file == script) {
                return Err(format!(
                    "{script} does not trigger now: see the Scripts list"
                ));
            }
            if file_sha(&self.ctx.vault, file).is_none() {
                st.offered.remove(at);
                return Err(format!("{file} is gone"));
            }
            st.offered.remove(at);
            let slot = st.slots.entry(script.to_owned()).or_default();
            if !slot.queue.iter().any(|f| f == file) {
                slot.queue.push_back(file.to_owned());
            }
            self.emit(script, file, FileState::Queued, None, None);
        }
        self.tick();
        Ok(())
    }

    /// No file waits for the debounce or in a queue, and no triggered run goes on.
    #[cfg(test)]
    pub fn idle(&self) -> bool {
        let st = self.lock();
        st.pending.is_empty()
            && st
                .slots
                .values()
                .all(|s| s.queue.is_empty() && s.running.is_none())
    }

    /// Removes the worktrees an earlier session left behind (the app ended during a run), and their
    /// branches when they hold no more than the input commit. Under the lock of the vault, without
    /// waiting for it (opening the vault must not wait for a sync): a busy vault leaves them for
    /// the next open.
    fn clean_stale_worktrees(&self) {
        let cleaned = crate::git::lock::with_vault_lock(&self.ctx.vault, Duration::ZERO, || {
            self.clean_stale_worktrees_locked();
            Ok(())
        });
        if let Err(e) = cleaned {
            log::warn!("folder triggers: stale worktrees stay: {e}");
        }
    }

    fn clean_stale_worktrees_locked(&self) {
        let runs = self.ctx.data_dir.join(RUNS_DIR);
        let Ok(repo) = Repository::open(&self.ctx.vault) else {
            return;
        };
        let Ok(names) = repo.worktrees() else {
            return;
        };
        for name in names.iter().flatten().flatten() {
            if !name.starts_with(WORKTREE_PREFIX) {
                continue;
            }
            let Ok(wt) = repo.find_worktree(name) else {
                continue;
            };
            if !wt.path().starts_with(&runs) {
                continue;
            }
            let branch = Repository::open_from_worktree(&wt).ok().and_then(|r| {
                let head = r.head().ok()?;
                let tip = head.peel_to_commit().ok()?;
                let only_input = tip.message().is_ok_and(|m| {
                    m.contains(&format!("\n{}: ", crate::git::SCRIPT_INPUT_TRAILER))
                });
                head.shorthand()
                    .ok()
                    .filter(|_| only_input)
                    .map(str::to_owned)
            });
            remove_worktree(&repo, name, wt.path());
            if let Some(branch) = branch {
                if let Ok(mut b) = repo.find_branch(&branch, BranchType::Local) {
                    let _ = b.delete();
                }
            }
        }
    }
}

fn remove_worktree(repo: &Repository, name: &str, dir: &Path) {
    let _ = fs::remove_dir_all(dir);
    if let Ok(wt) = repo.find_worktree(name) {
        let mut opts = git2::WorktreePruneOptions::new();
        opts.valid(true).working_tree(true);
        if let Err(e) = wt.prune(Some(&mut opts)) {
            log::warn!("folder triggers: the worktree {name} stays registered: {e}");
        }
    }
}

fn signature(repo: &Repository) -> Result<Signature<'static>, git2::Error> {
    repo.signature()
        .or_else(|_| Signature::now("Nixe", "nixe@localhost"))
}

/// Commits `paths` (vault-relative; written or deleted in the working tree of `repo`) on its
/// `HEAD`, nothing else.
fn commit_paths(repo: &Repository, paths: &[String], message: &str) -> Result<(), git2::Error> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| git2::Error::from_str("no working tree"))?
        .to_owned();
    let parent = repo.head()?.peel_to_commit()?;
    let mut index = repo.index()?;
    for path in paths {
        if workdir.join(path).is_file() {
            index.add_path(Path::new(path))?;
        } else {
            index.remove_path(Path::new(path))?;
        }
    }
    index.write()?;
    let tree = repo.find_tree(index.write_tree()?)?;
    let sig = signature(repo)?;
    repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &[&parent])?;
    Ok(())
}

/// The changed paths of the working tree of `repo`: the notes, and the other files.
fn changed(repo: &Repository) -> Result<(Vec<String>, Vec<String>), git2::Error> {
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false);
    let mut notes = Vec::new();
    let mut others = Vec::new();
    for entry in repo.statuses(Some(&mut opts))?.iter() {
        let Ok(path) = entry.path() else {
            continue;
        };
        if is_markdown_path(path) && candidate(path) {
            notes.push(path.to_owned());
        } else {
            others.push(path.to_owned());
        }
    }
    notes.sort();
    others.sort();
    Ok((notes, others))
}

/// A branch name of a run of `name` that does not exist yet.
fn branch_name(repo: &Repository, prefix: &str, name: &str, now: i64) -> String {
    use chrono::TimeZone;
    let stamp = chrono::Local
        .timestamp_millis_opt(now)
        .single()
        .map_or_else(
            || "00000000-000000".to_owned(),
            |t| t.format("%Y%m%d-%H%M%S").to_string(),
        );
    let base = format!("{prefix}script-{name}-{stamp}");
    let mut candidate = base.clone();
    let mut n = 2;
    while repo.find_branch(&candidate, BranchType::Local).is_ok() {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    candidate
}

/// A triggered run of the script `script` (`name`, trusted with `sha256`) for the vault file `file`
/// on a new branch from `HEAD`: a temporary worktree in the app data directory, the input commit,
/// the run with the triggered flag, the commit of the changed notes. The user's working tree,
/// index and branch are not written. A run that does not end `ok` or changes no note leaves no
/// branch.
#[expect(
    clippy::too_many_arguments,
    reason = "the parts of one run that the engine settled"
)]
pub fn run_triggered(
    ctx: &Context,
    script: &str,
    name: &str,
    sha256: &str,
    file: &str,
    prefix: &str,
    now: i64,
    cancel: &AtomicBool,
) -> Ended {
    let script_file = match script_path(&ctx.vault, script) {
        Ok(path) => path,
        Err(e) => return Ended::refused(e),
    };
    match read_script(&script_file) {
        Ok(read) if read.sha256.eq_ignore_ascii_case(sha256) => {}
        Ok(_) => return Ended::refused(format!("{script} changed since it was trusted")),
        Err(e) => return Ended::refused(e),
    }
    if !candidate(file) {
        return Ended::refused(format!("{file}: not a file of the vault"));
    }
    let input = match fs::symlink_metadata(ctx.vault.join(file)) {
        Ok(m) if m.is_file() => match fs::read(ctx.vault.join(file)) {
            Ok(bytes) => bytes,
            Err(e) => return Ended::refused(format!("{file}: {e}")),
        },
        _ => return Ended::refused(format!("{file} is gone")),
    };
    let input_sha = sha256_hex(&input);
    // The Git steps of the run take the lock of the vault (#1658): the branch from `HEAD` and the
    // input commit, then the commit of the changed notes. The script runs between them without
    // it, so a long run never holds up a sync. A busy vault refuses or fails the run.
    let started = crate::git::lock::locked(&ctx.vault, || {
        let repo = Repository::open(&ctx.vault)
            .map_err(|e| format!("the vault is no Git repository: {}", e.message()))?;
        let head = repo
            .head()
            .and_then(|h| h.peel_to_commit())
            .map_err(|e| format!("the vault has no commit: {}", e.message()))?;
        let branch = branch_name(&repo, prefix, name, now);
        repo.branch(&branch, &head, false)
            .map_err(|e| format!("{branch}: {}", e.message()))?;
        drop(head);
        Ok((repo, branch))
    });
    let (repo, branch) = match started {
        Ok(started) => started,
        Err(e) => return Ended::refused(e),
    };
    let wt_name = format!(
        "{WORKTREE_PREFIX}{}",
        branch
            .strip_prefix(prefix)
            .unwrap_or(&branch)
            .trim_start_matches("script-")
            .replace(['/', '\\'], "-")
    );
    let wt_dir = ctx.data_dir.join(RUNS_DIR).join(&wt_name);
    let mut ended = (|| {
        let wt = crate::git::lock::locked(&ctx.vault, || {
            fs::create_dir_all(ctx.data_dir.join(RUNS_DIR))
                .map_err(|e| format!("{}: {e}", ctx.data_dir.display()))?;
            let reference = repo
                .find_reference(&format!("refs/heads/{branch}"))
                .map_err(|e| e.message().to_owned())?;
            let mut opts = WorktreeAddOptions::new();
            opts.reference(Some(&reference));
            repo.worktree(&wt_name, &wt_dir, Some(&opts))
                .map_err(|e| format!("the worktree of the run: {}", e.message()))?;
            let wt = Repository::open(&wt_dir).map_err(|e| e.message().to_owned())?;
            let target = wt_dir.join(file);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("{file}: {e}"))?;
            }
            fs::write(&target, &input).map_err(|e| format!("{file}: {e}"))?;
            let message = format!(
                "script input: {file}\n\n{}: {file}\n",
                crate::git::SCRIPT_INPUT_TRAILER
            );
            commit_paths(&wt, &[file.to_owned()], &message)
                .map_err(|e| format!("the input commit: {}", e.message()))?;
            Ok(wt)
        })?;
        let request = Request {
            script: script_file.to_string_lossy().into_owned(),
            dir: wt_dir.clone(),
            file: Some(file.to_owned()),
            selection: None,
            inputs: BTreeMap::new(),
            expect_sha256: Some(sha256.to_owned()),
            // nobody started or watches it: the runner limits it or refuses it
            triggered: true,
        };
        let outcome = runner::run(&request, &ctx.host, cancel);
        let mut ended = Ended {
            status: outcome.record.status.as_str(),
            busy: outcome.record.status == Status::Refused
                && outcome.reason.as_deref() == Some(BUSY),
            reason: outcome.reason,
            branch: None,
            dropped_files: Vec::new(),
            input_sha256: Some(input_sha.clone()),
        };
        if outcome.record.status != Status::Ok {
            return Ok(ended);
        }
        crate::git::lock::locked(&ctx.vault, || {
            let (notes, others) = changed(&wt).map_err(|e| e.message().to_owned())?;
            ended.dropped_files = others;
            if !notes.is_empty() {
                commit_paths(&wt, &notes, &format!("script {name}: {file}"))
                    .map_err(|e| format!("the commit of the run: {}", e.message()))?;
                ended.branch = Some(branch.clone());
            }
            Ok(())
        })?;
        Ok::<_, String>(ended)
    })()
    .unwrap_or_else(|e| Ended {
        status: Status::Failed.as_str(),
        reason: Some(e),
        branch: None,
        dropped_files: Vec::new(),
        input_sha256: None,
        busy: false,
    });
    // Without the lock: only the run's own worktree and branch, which no sync touches, so a busy
    // vault never leaves them behind.
    remove_worktree(&repo, &wt_name, &wt_dir);
    if ended.branch.is_none() {
        match repo.find_branch(&branch, BranchType::Local) {
            Ok(mut b) => {
                if let Err(e) = b.delete() {
                    log::warn!("folder triggers: {branch} stays: {e}");
                }
            }
            Err(e) => log::warn!("folder triggers: {branch}: {e}"),
        }
    }
    if ended.status != Status::Ok.as_str() {
        ended.input_sha256 = None;
    }
    ended
}

// ----- Tauri -----

/// Starts the folder triggers of the vault `root` (vault open); the engine of another vault ends.
pub fn open_vault(app: &AppHandle, root: &Path) {
    let Some(scripts) = app.try_state::<Scripts>() else {
        return;
    };
    let Ok(key) = vault_key(root) else {
        return;
    };
    let mut current = scripts.triggers.lock().unwrap_or_else(|e| e.into_inner());
    if current.as_ref().is_some_and(|e| e.vault_key() == key) {
        return;
    }
    let (Ok(data_dir), Ok(config_dir)) = (app.path().app_data_dir(), app.path().app_config_dir())
    else {
        return;
    };
    let emitter = app.clone();
    let ctx = Context {
        vault: PathBuf::from(&key),
        data_dir,
        config_dir,
        host: nixe_host(),
        path: std::env::var_os("PATH"),
        runs: scripts.runs(),
        clock: system_clock(),
        emit: Arc::new(move |event| {
            let _ = emitter.emit(TRIGGER_EVENT, event);
        }),
    };
    let engine = match Engine::open(ctx) {
        Ok(engine) => engine,
        Err(e) => {
            log::warn!("folder triggers: {e}");
            *current = None;
            return;
        }
    };
    let weak: Weak<Engine> = Arc::downgrade(&engine);
    *current = Some(engine);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        // the engine of a vault that is no longer open ends its ticker
        let Some(engine) = weak.upgrade() else {
            break;
        };
        engine.tick();
    });
}

/// Hands the paths of one batch of the vault watcher to the folder triggers.
pub fn notice(app: &AppHandle, paths: &[PathBuf]) {
    let Some(scripts) = app.try_state::<Scripts>() else {
        return;
    };
    let engine = scripts
        .triggers
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    if let Some(engine) = engine {
        engine.notice(paths);
    }
}

fn engine_of(
    state: &State<'_, AppState>,
    scripts: &State<'_, Scripts>,
) -> Result<Arc<Engine>, String> {
    let vault = crate::commands::files::vault_root_of(state)?;
    let key = vault_key(&vault)?;
    scripts
        .triggers
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .filter(|e| e.vault_key() == key)
        .ok_or_else(|| "the folder triggers of this vault have not started".into())
}

/// The files of the open vault that wait until the user chooses them.
#[tauri::command]
pub fn script_trigger_offered(
    state: State<'_, AppState>,
    scripts: State<'_, Scripts>,
) -> Result<Vec<Offered>, CommandError> {
    Ok(engine_of(&state, &scripts)?.offered())
}

/// Runs the offered `file` of the script `script` (both vault-relative).
#[tauri::command]
pub fn script_trigger_run_offered(
    state: State<'_, AppState>,
    scripts: State<'_, Scripts>,
    script: String,
    file: String,
) -> Result<(), CommandError> {
    (engine_of(&state, &scripts)?.run_offered(&script, &file)).map_err(CommandError::from)
}

// The fake harness is a shell script.
#[cfg(all(test, unix))]
mod tests;
