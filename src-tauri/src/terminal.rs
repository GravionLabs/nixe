//! Terminal sessions (#359): a PTY per session with the shell in the vault root, desktop only.
//! The output of a session goes to the frontend as events; every session has one reader thread
//! that ends when the child exits or the session is closed, and one writer thread for the input.
//! A session whose child exits by itself is reaped and removed before its `Exit` event (#1650).

use crate::command_error::CommandError;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use base64::Engine;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::access::Access;
use crate::commands::access::{confirm, german};
use crate::AppState;

/// How long closing waits for the reader thread to end.
const JOIN_TIMEOUT: Duration = Duration::from_secs(2);

/// A program and its arguments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shell {
    pub program: String,
    pub args: Vec<String>,
    /// The `PATH` the program starts with; none keeps the one of the process.
    pub path: Option<std::ffi::OsString>,
}

impl Shell {
    fn new(program: &str) -> Self {
        Shell {
            program: program.into(),
            args: Vec::new(),
            path: None,
        }
    }
}

/// The default shell. Unix: `SHELL` when set and not empty, else `/bin/sh`. Windows: `pwsh`, then
/// `powershell`, then `cmd`; `found` tells whether a program is on the `PATH`.
pub fn detect_shell(env_shell: Option<&str>, windows: bool, found: impl Fn(&str) -> bool) -> Shell {
    if windows {
        let program = ["pwsh", "powershell"]
            .into_iter()
            .find(|p| found(p))
            .unwrap_or("cmd");
        return Shell::new(program);
    }
    match env_shell.map(str::trim).filter(|s| !s.is_empty()) {
        Some(shell) => Shell::new(shell),
        None => Shell::new("/bin/sh"),
    }
}

/// The file suffixes a bare program name is tried with. Windows: `.exe`, `.cmd`, `.bat` in that
/// order; an extensionless file (npm's sh shim next to `name.cmd`) is never a program there, because
/// `CreateProcessW` cannot start it. Unix: unchanged, the name as it is, then the same suffixes.
pub fn program_suffixes(windows: bool) -> &'static [&'static str] {
    if windows {
        &[".exe", ".cmd", ".bat"]
    } else {
        &["", ".exe", ".cmd", ".bat"]
    }
}

/// The file `name` (with the Windows executable suffixes) in a directory of `path`, if any.
pub fn find_program(name: &str, path: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
    find_program_in(name, path, cfg!(windows), is_executable)
}

/// `find_program` with the platform and the executable check passed in, so the order is tested on
/// every platform. The first `PATH` directory with a match wins; within a directory the first suffix.
pub fn find_program_in(
    name: &str,
    path: Option<&std::ffi::OsStr>,
    windows: bool,
    is_exec: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    let path = path?;
    std::env::split_paths(path).find_map(|dir| {
        program_suffixes(windows)
            .iter()
            .map(|ext| dir.join(format!("{name}{ext}")))
            .find(|p| is_exec(p))
    })
}

#[cfg(unix)]
fn is_executable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata()
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(not(unix))]
fn is_executable(p: &Path) -> bool {
    p.is_file()
}

/// True when `name` exists in a `PATH` directory.
fn on_path(name: &str) -> bool {
    find_program(name, std::env::var_os("PATH").as_deref()).is_some()
}

/// The `PATH` to look presets up in and to start them with: the login shell's on macOS and Linux
/// (#970), the process `PATH` on Windows.
pub fn lookup_path() -> Option<std::ffi::OsString> {
    if cfg!(windows) {
        std::env::var_os("PATH")
    } else {
        crate::login_path::login_path()
    }
}

/// An agent CLI that a tab can start in the vault root instead of the shell. The list is data:
/// a new entry is a new preset; the frontend names them by `id`.
pub struct Preset {
    pub id: &'static str,
    pub program: &'static str,
    /// Arguments after the program; empty starts the CLI interactively.
    pub args: &'static [&'static str],
    pub install_hint: &'static str,
}

pub const PRESETS: &[Preset] = &[
    Preset {
        id: "claude",
        program: "claude",
        args: &[],
        install_hint: "Claude Code is not installed. Install it from https://docs.claude.com/en/docs/claude-code and make sure `claude` is on your PATH.",
    },
    Preset {
        id: "copilot",
        program: "copilot",
        args: &[],
        install_hint: "GitHub Copilot CLI is not installed. Install it from https://github.com/features/copilot/cli and make sure `copilot` is on your PATH.",
    },
    // Not listed in the frontend's presets: started by "Update vault skills" (#445).
    Preset {
        id: "skills-update",
        program: "npx",
        args: &["skills", "update", "-y"],
        install_hint: "npx is not installed. Install Node.js from https://nodejs.org (it includes npx) and make sure `npx` is on your PATH.",
    },
    // For a vault whose lock names GravionLabs/skills: installs the `vault-setup` that knows the move (#1070).
    Preset {
        id: "vault-setup-install",
        program: "npx",
        args: &["skills", "add", "GravionLabs/nixe", "--skill", "vault-setup", "-y"],
        install_hint: "npx is not installed. Install Node.js from https://nodejs.org (it includes npx) and make sure `npx` is on your PATH.",
    },
    Preset {
        id: "claude-vault-setup",
        program: "claude",
        args: &["/vault-setup update"],
        install_hint: "Claude Code is not installed. Install it from https://docs.claude.com/en/docs/claude-code and make sure `claude` is on your PATH.",
    },
];

/// The shell for a preset: its program as found on `path`. An unknown id or a missing program is
/// an error whose text is for the user (the install hint).
pub fn preset_shell(
    presets: &[Preset],
    id: &str,
    path: Option<&std::ffi::OsStr>,
) -> Result<Shell, String> {
    if let Some(list) = id.strip_prefix(SKILLS_ADD_PREFIX) {
        return skills_add_shell(list, path);
    }
    let preset = presets
        .iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("unknown terminal preset “{id}”"))?;
    let found =
        find_program(preset.program, path).ok_or_else(|| preset.install_hint.to_string())?;
    Ok(Shell {
        program: found.to_string_lossy().into_owned(),
        args: preset.args.iter().map(|a| a.to_string()).collect(),
        path: path.map(|p| p.to_owned()),
    })
}

/// The ids of `ids` whose CLI is installed on `path`, in the order given; an unknown id is not
/// installed. One call answers for all presets of the toolbar (#1361).
pub fn installed_presets(
    presets: &[Preset],
    ids: &[String],
    path: Option<&std::ffi::OsStr>,
) -> Vec<String> {
    ids.iter()
        .filter(|id| {
            presets
                .iter()
                .find(|p| p.id == id.as_str())
                .is_some_and(|p| find_program(p.program, path).is_some())
        })
        .cloned()
        .collect()
}

/// The id prefix of the install of the skills of a new vault: `skills-add:a,b` runs
/// `npx skills add GravionLabs/nixe --skill a b -y` (#1100).
pub const SKILLS_ADD_PREFIX: &str = "skills-add:";

fn skills_add_shell(list: &str, path: Option<&std::ffi::OsStr>) -> Result<Shell, String> {
    let skills: Vec<&str> = list.split(',').collect();
    let valid = |s: &str| {
        s.starts_with(|c: char| c.is_ascii_lowercase())
            && s.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    if skills.is_empty() || !skills.iter().all(|s| valid(s)) {
        return Err(format!("not a list of skill names: “{list}”"));
    }
    let found = find_program("npx", path).ok_or_else(|| NPX_HINT.to_string())?;
    let mut args: Vec<String> = ["skills", "add", "GravionLabs/nixe", "--skill"]
        .iter()
        .map(|a| a.to_string())
        .collect();
    args.extend(skills.iter().map(|s| s.to_string()));
    args.push("-y".into());
    Ok(Shell {
        program: found.to_string_lossy().into_owned(),
        args,
        path: path.map(|p| p.to_owned()),
    })
}

const NPX_HINT: &str = "npx is not installed. Install Node.js from https://nodejs.org (it includes npx) and make sure `npx` is on your PATH.";

/// The characters that `cmd.exe` reads in the arguments of a batch file (`%` expands even in quotes).
const BATCH_SPECIAL: &str = "\"%!^&|<>()\r\n";

/// A `.cmd` or `.bat` file: Windows starts it through `cmd.exe`, which parses its command line again.
fn is_batch_file(program: &Path) -> bool {
    program
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
}

/// The name of a skill that may be started: `[a-z0-9][a-z0-9-]{0,63}`.
pub fn is_skill_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 64
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

/// The start of skill `name` of the vault `vault` with agent `agent` (#1123): the program and the
/// arguments come from `skills::SKILL_AGENTS`, the prompt `skills::skill_prompt` is the last argument,
/// one argv entry that no shell reads. A name that is not a skill of the vault or not of the pattern,
/// an unknown agent and a program not on `path` (its install hint) are errors for the user.
pub fn skill_shell(
    agent: &str,
    name: &str,
    args: &str,
    vault: &Path,
    path: Option<&std::ffi::OsStr>,
) -> Result<Shell, String> {
    let entry = crate::skills::SKILL_AGENTS
        .iter()
        .find(|a| a.id == agent)
        .ok_or_else(|| format!("unknown agent for skills: “{agent}”"))?;
    if !is_skill_name(name)
        || !crate::skills::list_with(vault)
            .iter()
            .any(|s| s.name == name)
    {
        return Err(format!("“{name}” is not a skill of this vault"));
    }
    let prompt = crate::skills::skill_prompt(agent, name, args)?;
    let found = find_program(entry.program, path).ok_or_else(|| entry.install_hint.to_string())?;
    if is_batch_file(&found) {
        if let Some(c) = prompt.chars().find(|c| BATCH_SPECIAL.contains(*c)) {
            return Err(format!(
                "{} is a batch file, which reads its arguments through cmd.exe: the arguments cannot contain “{}”.",
                found.display(),
                c.escape_default()
            ));
        }
    }
    let mut argv: Vec<String> = entry.prompt_args.iter().map(|a| a.to_string()).collect();
    argv.push(prompt);
    Ok(Shell {
        program: found.to_string_lossy().into_owned(),
        args: argv,
        path: path.map(|p| p.to_owned()),
    })
}

/// The shell of this machine.
pub fn default_shell() -> Shell {
    detect_shell(
        std::env::var("SHELL").ok().as_deref(),
        cfg!(windows),
        on_path,
    )
}

/// What a session reports to its sink.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Output(Vec<u8>),
    /// The output ended: the child exited or the session was closed.
    Exit,
}

type Sink = Arc<dyn Fn(Event) + Send + Sync>;

struct Session {
    master: Box<dyn MasterPty + Send>,
    /// To the writer thread, which ends when this is dropped.
    input: Sender<Vec<u8>>,
    child: Box<dyn Child + Send + Sync>,
    reader: Option<JoinHandle<()>>,
    reader_done: Arc<AtomicBool>,
    /// The reader thread waits for this before it emits; `attach` sends it. Dropped on close.
    go: Option<Sender<()>>,
}

/// The open sessions by id.
#[derive(Default)]
pub struct Sessions {
    next: AtomicU64,
    map: Arc<Mutex<HashMap<u64, Session>>>,
}

impl Sessions {
    /// Starts `shell` in `cwd` and returns the session id.
    pub fn open(
        &self,
        shell: &Shell,
        cwd: &Path,
        rows: u16,
        cols: u16,
        sink: impl Fn(u64, Event) + Send + Sync + 'static,
    ) -> Result<u64, String> {
        let pair = native_pty_system()
            .openpty(size(rows, cols))
            .map_err(|e| format!("terminal: {e}"))?;
        let mut cmd = CommandBuilder::new(&shell.program);
        cmd.args(&shell.args);
        cmd.cwd(cwd);
        cmd.env("TERM", "xterm-256color");
        if let Some(path) = &shell.path {
            cmd.env("PATH", path);
        }
        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("terminal: {}: {e}", shell.program))?;
        // The slave end must close here, else the reader never sees the end of the output.
        drop(pair.slave);
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("terminal: {e}"))?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("terminal: {e}"))?;

        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let sink: Sink = Arc::new(move |event| sink(id, event));
        let done = Arc::new(AtomicBool::new(false));
        let thread_done = done.clone();
        let (go, wait) = std::sync::mpsc::channel::<()>();
        // A write blocks while the child does not read: it has a thread of its own, so that neither
        // the caller (the main thread) nor the lock of the sessions waits for it.
        let (input, pending) = std::sync::mpsc::channel::<Vec<u8>>();
        std::thread::Builder::new()
            .name(format!("terminal-{id}-input"))
            .spawn(move || {
                for data in pending {
                    if let Err(e) = writer.write_all(&data).and_then(|_| writer.flush()) {
                        log::warn!("terminal {id}: input not written: {e}");
                        break;
                    }
                }
            })
            .map_err(|e| format!("terminal: {e}"))?;
        let sessions = self.map.clone();
        let handle = std::thread::Builder::new()
            .name(format!("terminal-{id}"))
            .spawn(move || {
                // The frontend listens only once it has the id; output before that would be lost.
                // A closed session drops the sender, which ends the wait too.
                let _ = wait.recv();
                let mut buf = [0u8; 8192];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    sink(Event::Output(buf[..n].to_vec()));
                }
                thread_done.store(true, Ordering::SeqCst);
                // The child ended by itself: reap it here. After `close` there is nothing to remove.
                let ended = sessions.lock().unwrap().remove(&id);
                if let Some(mut session) = ended {
                    session.reader = None; // this thread: it cannot wait for itself
                    finish(session);
                }
                sink(Event::Exit);
            })
            .map_err(|e| format!("terminal: {e}"))?;
        self.map.lock().unwrap().insert(
            id,
            Session {
                master: pair.master,
                input,
                child,
                reader: Some(handle),
                reader_done: done,
                go: Some(go),
            },
        );
        Ok(id)
    }

    /// The frontend listens now: the output of the session starts to flow.
    pub fn attach(&self, id: u64) -> Result<(), String> {
        let mut map = self.map.lock().unwrap();
        let session = map.get_mut(&id).ok_or_else(|| not_open(id))?;
        if let Some(go) = session.go.take() {
            let _ = go.send(());
        }
        Ok(())
    }

    /// Queues `data` for the shell; it does not wait until the child reads it.
    pub fn write(&self, id: u64, data: &[u8]) -> Result<(), String> {
        let map = self.map.lock().unwrap();
        let session = map.get(&id).ok_or_else(|| not_open(id))?;
        session
            .input
            .send(data.to_vec())
            .map_err(|_| "terminal: the input is closed".to_string())
    }

    pub fn resize(&self, id: u64, rows: u16, cols: u16) -> Result<(), String> {
        let map = self.map.lock().unwrap();
        let session = map.get(&id).ok_or_else(|| not_open(id))?;
        session
            .master
            .resize(size(rows, cols))
            .map_err(|e| format!("terminal: {e}"))
    }

    /// Kills the child, reaps it and frees the session; an error when it is not open.
    pub fn close(&self, id: u64) -> Result<(), String> {
        let session = self
            .map
            .lock()
            .unwrap()
            .remove(&id)
            .ok_or_else(|| not_open(id))?;
        finish(session);
        Ok(())
    }

    /// Closes every session (app exit).
    pub fn close_all(&self) {
        let sessions: Vec<Session> = self.map.lock().unwrap().drain().map(|(_, s)| s).collect();
        sessions.into_iter().for_each(finish);
    }

    #[cfg(all(test, unix))]
    fn len(&self) -> usize {
        self.map.lock().unwrap().len()
    }
}

fn finish(mut session: Session) {
    let _ = session.child.kill();
    let _ = session.child.wait();
    // Dropping the master ends the reader on Windows, where closing the console is what ends it.
    drop(session.input);
    drop(session.master);
    if let Some(handle) = session.reader.take() {
        // A grandchild that keeps the terminal open could hold the reader: do not wait for ever.
        let deadline = Instant::now() + JOIN_TIMEOUT;
        while !session.reader_done.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        if session.reader_done.load(Ordering::SeqCst) {
            let _ = handle.join();
        }
    }
}

fn size(rows: u16, cols: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn not_open(id: u64) -> String {
    format!("terminal {id} is not open")
}

#[derive(Serialize, Clone)]
struct OutputPayload {
    /// Base64 of the raw bytes: a read may end inside a UTF-8 sequence.
    data: String,
}

fn ensure_enabled(app: &AppHandle) -> Result<(), String> {
    check_enabled(&app.state::<Access>())
}

/// Ok when the user confirmed the terminal ([`terminal_set_enabled`]); every command starts with
/// it. The settings file, which the webview writes, does not count.
fn check_enabled(access: &Access) -> Result<(), String> {
    if access.terminal_enabled() {
        Ok(())
    } else {
        Err("the terminal is turned off".into())
    }
}

/// Whether the terminal is on.
#[tauri::command]
pub fn terminal_is_enabled(access: State<'_, Access>) -> bool {
    access.terminal_enabled()
}

/// Turns the terminal on or off. Turning it on asks the user natively, with the warning; the
/// answer is what it returns.
#[tauri::command]
pub async fn terminal_set_enabled(app: AppHandle, enabled: bool) -> bool {
    let access = app.state::<Access>();
    if !enabled {
        access.set_terminal(false);
        return false;
    }
    if access.terminal_enabled() {
        return true;
    }
    let (title, message, ok) = if german(&app) {
        (
            "Terminal aktivieren",
            "Das Terminal startet eine Shell mit deinen Rechten im Vault. Befehle darin können alles, was du kannst. Aktivieren?",
            "Aktivieren",
        )
    } else {
        (
            "Enable terminal",
            "The terminal starts a shell with your rights in the vault. Commands in it can do anything you can. Enable it?",
            "Enable",
        )
    };
    let confirmed = confirm(&app, title, message.to_string(), ok).await;
    if confirmed {
        access.set_terminal(true);
    }
    confirmed
}

/// Checks that the CLI of preset `id` is installed; the error is the install hint.
#[tauri::command]
pub fn terminal_preset_check(app: AppHandle, id: String) -> Result<(), CommandError> {
    ensure_enabled(&app)?;
    (preset_shell(PRESETS, &id, lookup_path().as_deref()).map(|_| ())).map_err(CommandError::from)
}

/// The ids of `ids` whose CLI is installed. It only looks at the PATH and starts nothing, so it
/// answers also while the terminal is off: the settings page marks a preset that is missing.
#[tauri::command]
pub fn terminal_presets_installed(ids: Vec<String>) -> Vec<String> {
    installed_presets(PRESETS, &ids, lookup_path().as_deref())
}

/// Starts the shell (or the CLI of `preset`) in the vault root; output arrives as `terminal-output-<id>` events and the
/// end as `terminal-exit-<id>`.
#[tauri::command]
pub fn terminal_open(
    app: AppHandle,
    state: State<'_, AppState>,
    sessions: State<'_, Sessions>,
    rows: u16,
    cols: u16,
    preset: Option<String>,
) -> Result<u64, CommandError> {
    ensure_enabled(&app)?;
    let root: PathBuf = crate::commands::files::vault_root_of(&state)?;
    let shell = match preset {
        Some(id) => preset_shell(PRESETS, &id, lookup_path().as_deref())?,
        None => default_shell(),
    };
    open_with_events(&app, &sessions, &shell, &root, rows, cols)
}

/// Opens a session of `shell` in `root` whose output and end go to the frontend as events.
fn open_with_events(
    app: &AppHandle,
    sessions: &Sessions,
    shell: &Shell,
    root: &Path,
    rows: u16,
    cols: u16,
) -> Result<u64, CommandError> {
    let handle = app.clone();
    (sessions.open(shell, root, rows, cols, move |id, event| {
        let _ = match event {
            Event::Output(bytes) => handle.emit(
                &format!("terminal-output-{id}"),
                OutputPayload {
                    data: base64::engine::general_purpose::STANDARD.encode(bytes),
                },
            ),
            Event::Exit => handle.emit(&format!("terminal-exit-{id}"), ()),
        };
    }))
    .map_err(CommandError::from)
}

/// Checks that skill `skill` of the open vault can start with `agent` and `args`; the error is for
/// the user (the install hint of a missing agent, a refused name).
#[tauri::command]
pub fn terminal_skill_check(
    app: AppHandle,
    state: State<'_, AppState>,
    agent: String,
    skill: String,
    args: String,
) -> Result<(), CommandError> {
    ensure_enabled(&app)?;
    let root: PathBuf = crate::commands::files::vault_root_of(&state)?;
    (skill_shell(&agent, &skill, &args, &root, lookup_path().as_deref()).map(|_| ()))
        .map_err(CommandError::from)
}

/// Starts `agent` in the vault root with the call of skill `skill` and `args` as its initial prompt
/// (#1123); events as `terminal_open`. The frontend names the agent, never a program or an argument.
#[expect(
    clippy::too_many_arguments,
    reason = "one argument per field of the frontend call: the names are the IPC contract"
)]
#[tauri::command]
pub fn terminal_open_skill(
    app: AppHandle,
    state: State<'_, AppState>,
    sessions: State<'_, Sessions>,
    rows: u16,
    cols: u16,
    agent: String,
    skill: String,
    args: String,
) -> Result<u64, CommandError> {
    ensure_enabled(&app)?;
    let root: PathBuf = crate::commands::files::vault_root_of(&state)?;
    let shell = skill_shell(&agent, &skill, &args, &root, lookup_path().as_deref())?;
    open_with_events(&app, &sessions, &shell, &root, rows, cols)
}

/// Starts the output of session `id`; call it once the listeners for its events are registered.
#[tauri::command]
pub fn terminal_attach(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: u64,
) -> Result<(), CommandError> {
    ensure_enabled(&app)?;
    (sessions.attach(id)).map_err(CommandError::from)
}

/// Sends input to the shell of session `id`.
#[tauri::command]
pub fn terminal_write(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: u64,
    data: String,
) -> Result<(), CommandError> {
    ensure_enabled(&app)?;
    (sessions.write(id, data.as_bytes())).map_err(CommandError::from)
}

#[tauri::command]
pub fn terminal_resize(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: u64,
    rows: u16,
    cols: u16,
) -> Result<(), CommandError> {
    ensure_enabled(&app)?;
    (sessions.resize(id, rows, cols)).map_err(CommandError::from)
}

#[tauri::command]
pub fn terminal_close(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: u64,
) -> Result<(), CommandError> {
    ensure_enabled(&app)?;
    (sessions.close(id)).map_err(CommandError::from)
}

#[cfg(all(test, unix))]
mod session_tests;
#[cfg(test)]
mod tests;
