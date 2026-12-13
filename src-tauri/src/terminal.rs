//! Terminal sessions (#359): a PTY per session with the shell in the vault root, desktop only.
//! The output of a session goes to the frontend as events; every session has one reader thread
//! that ends when the child exits or the session is closed.

use crate::command_error::CommandError;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use base64::Engine;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{settings, AppState};

/// Key of the setting that turns the terminal on; off by default.
const ENABLED_KEY: &str = "terminalEnabled";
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

/// Whether the text of `settings.json` turns the terminal on (missing or damaged text: off).
pub fn is_enabled(settings: Option<&str>) -> bool {
    settings
        .and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok())
        .and_then(|v| v.get(ENABLED_KEY).and_then(|b| b.as_bool()))
        .unwrap_or(false)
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
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    reader: Option<JoinHandle<()>>,
    reader_done: Arc<AtomicBool>,
    /// The reader thread waits for this before it emits; `attach` sends it. Dropped on close.
    go: Option<std::sync::mpsc::Sender<()>>,
}

/// The open sessions by id.
#[derive(Default)]
pub struct Sessions {
    next: AtomicU64,
    map: Mutex<HashMap<u64, Session>>,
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
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("terminal: {e}"))?;

        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let sink: Sink = Arc::new(move |event| sink(id, event));
        let done = Arc::new(AtomicBool::new(false));
        let thread_done = done.clone();
        let (go, wait) = std::sync::mpsc::channel::<()>();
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
                sink(Event::Exit);
            })
            .map_err(|e| format!("terminal: {e}"))?;
        self.map.lock().unwrap().insert(
            id,
            Session {
                master: pair.master,
                writer,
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

    /// Sends `data` to the shell.
    pub fn write(&self, id: u64, data: &[u8]) -> Result<(), String> {
        let mut map = self.map.lock().unwrap();
        let session = map.get_mut(&id).ok_or_else(|| not_open(id))?;
        session
            .writer
            .write_all(data)
            .and_then(|_| session.writer.flush())
            .map_err(|e| format!("terminal: {e}"))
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

    #[cfg(test)]
    fn len(&self) -> usize {
        self.map.lock().unwrap().len()
    }
}

fn finish(mut session: Session) {
    let _ = session.child.kill();
    let _ = session.child.wait();
    // Dropping the master ends the reader on Windows, where closing the console is what ends it.
    drop(session.writer);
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
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    check_enabled(&dir)
}

/// Ok when the settings file in `dir` turns the terminal on; every command starts with it.
fn check_enabled(dir: &Path) -> Result<(), String> {
    if is_enabled(settings::read_settings(dir)?.as_deref()) {
        Ok(())
    } else {
        Err("the terminal is turned off in the settings".into())
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::sync::mpsc;

    #[test]
    fn shell_from_env_else_bin_sh() {
        let none = |_: &str| false;
        assert_eq!(
            detect_shell(Some("/bin/zsh"), false, none).program,
            "/bin/zsh"
        );
        assert_eq!(detect_shell(None, false, none).program, "/bin/sh");
        assert_eq!(detect_shell(Some("  "), false, none).program, "/bin/sh");
    }

    #[test]
    fn windows_order_is_pwsh_powershell_cmd() {
        assert_eq!(detect_shell(None, true, |_| true).program, "pwsh");
        assert_eq!(
            detect_shell(None, true, |p| p == "powershell").program,
            "powershell"
        );
        assert_eq!(detect_shell(None, true, |_| false).program, "cmd");
        // SHELL is ignored on Windows.
        assert_eq!(
            detect_shell(Some("/bin/zsh"), true, |_| false).program,
            "cmd"
        );
    }

    #[test]
    fn program_suffixes_by_platform() {
        assert_eq!(program_suffixes(false), &["", ".exe", ".cmd", ".bat"]);
        assert_eq!(program_suffixes(true), &[".exe", ".cmd", ".bat"]);
    }

    #[test]
    fn windows_prefers_cmd_over_the_extensionless_npm_shim() {
        let dir = TestDir::new("nixe-term-win-shim-");
        std::fs::write(dir.join("copilot"), "#!/bin/sh\n").unwrap();
        std::fs::write(dir.join("copilot.cmd"), "@echo off\r\n").unwrap();
        let path = std::env::join_paths([dir.as_ref()]).unwrap();
        let found = find_program_in("copilot", Some(&path), true, |p| p.is_file());
        assert_eq!(found, Some(dir.join("copilot.cmd")));
    }

    #[test]
    fn windows_never_picks_a_file_without_suffix() {
        let dir = TestDir::new("nixe-term-win-bare-");
        std::fs::write(dir.join("copilot"), "#!/bin/sh\n").unwrap();
        let path = std::env::join_paths([dir.as_ref()]).unwrap();
        assert_eq!(
            find_program_in("copilot", Some(&path), true, |p| p.is_file()),
            None
        );
    }

    #[test]
    fn windows_exe_wins_over_cmd_and_the_first_directory_wins() {
        let first = TestDir::new("nixe-term-win-first-");
        let second = TestDir::new("nixe-term-win-second-");
        std::fs::write(first.join("agent.cmd"), "").unwrap();
        std::fs::write(second.join("agent.exe"), "").unwrap();
        std::fs::write(second.join("agent.cmd"), "").unwrap();
        let path = std::env::join_paths([first.as_ref(), second.as_ref()]).unwrap();
        // The first directory has only `.cmd`, so it wins over the `.exe` of the second.
        assert_eq!(
            find_program_in("agent", Some(&path), true, |p| p.is_file()),
            Some(first.join("agent.cmd"))
        );
        std::fs::write(first.join("agent.exe"), "").unwrap();
        assert_eq!(
            find_program_in("agent", Some(&path), true, |p| p.is_file()),
            Some(first.join("agent.exe"))
        );
    }

    #[test]
    fn unix_resolution_is_unchanged() {
        let dir = TestDir::new("nixe-term-unix-");
        std::fs::write(dir.join("tool.cmd"), "").unwrap();
        let path = std::env::join_paths([dir.as_ref()]).unwrap();
        assert_eq!(
            find_program_in("tool", Some(&path), false, |p| p.is_file()),
            Some(dir.join("tool.cmd"))
        );
        // The bare name still comes before the suffixed files.
        std::fs::write(dir.join("tool"), "").unwrap();
        assert_eq!(
            find_program_in("tool", Some(&path), false, |p| p.is_file()),
            Some(dir.join("tool"))
        );
    }

    #[test]
    fn enabled_only_by_an_explicit_true() {
        assert!(!is_enabled(None));
        assert!(!is_enabled(Some("not json")));
        assert!(!is_enabled(Some("{}")));
        assert!(!is_enabled(Some(r#"{"terminalEnabled":"yes"}"#)));
        assert!(!is_enabled(Some(r#"{"terminalEnabled":false}"#)));
        assert!(is_enabled(Some(r#"{"terminalEnabled":true}"#)));
    }

    #[test]
    fn commands_are_refused_unless_enabled_in_the_settings_file() {
        let dir = TestDir::new("nixe-term-set-");
        let err = check_enabled(&dir).unwrap_err();
        assert!(err.contains("turned off"), "{err}");
        settings::write_settings(&dir, r#"{"terminalEnabled":false}"#).unwrap();
        assert!(check_enabled(&dir).is_err());
        settings::write_settings(&dir, r#"{"terminalEnabled":true}"#).unwrap();
        assert!(check_enabled(&dir).is_ok());
    }

    #[cfg(unix)]
    fn temp_bin(tag: &str, name: &str, mode: u32) -> TestDir {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new(&format!("nixe-term-{tag}-"));
        let file = dir.join(name);
        std::fs::write(&file, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(mode)).unwrap();
        dir
    }

    #[cfg(unix)]
    #[test]
    fn preset_cli_is_found_on_the_path() {
        let dir = temp_bin("found", "claude", 0o755);
        let path = std::env::join_paths([&*dir]).unwrap();
        let shell = preset_shell(PRESETS, "claude", Some(&path)).unwrap();
        assert_eq!(PathBuf::from(&shell.program), dir.join("claude"));
        assert!(shell.args.is_empty());
        // The started CLI gets the same PATH it was found on.
        assert_eq!(shell.path.as_deref(), Some(&*path));
    }

    #[cfg(unix)]
    #[test]
    fn preset_cli_missing_gives_the_install_hint() {
        // A file without the execute bit does not count.
        let dir = temp_bin("missing", "copilot", 0o644);
        let path = std::env::join_paths([&*dir]).unwrap();
        let err = preset_shell(PRESETS, "copilot", Some(&path)).unwrap_err();
        assert!(err.contains("not installed"), "{err}");
        assert!(err.contains("copilot"), "{err}");
        assert!(preset_shell(PRESETS, "claude", Some(&path)).is_err());
        assert!(preset_shell(PRESETS, "claude", None).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn installed_presets_lists_the_found_clis_in_the_given_order() {
        let dir = temp_bin("installed", "copilot", 0o755);
        let path = std::env::join_paths([&*dir]).unwrap();
        let ids: Vec<String> = ["claude", "copilot", "unknown", "skills-add:vault-setup"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            installed_presets(PRESETS, &ids, Some(&path)),
            vec!["copilot"]
        );
        assert!(installed_presets(PRESETS, &ids, None).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn skills_update_runs_npx_with_its_arguments() {
        let dir = temp_bin("npx", "npx", 0o755);
        let path = std::env::join_paths([&*dir]).unwrap();
        let shell = preset_shell(PRESETS, "skills-update", Some(&path)).unwrap();
        assert_eq!(PathBuf::from(&shell.program), dir.join("npx"));
        assert_eq!(shell.args, ["skills", "update", "-y"]);
        let err = preset_shell(PRESETS, "skills-update", None).unwrap_err();
        assert!(err.contains("Node.js"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn vault_setup_install_adds_the_skill_from_nixe() {
        let dir = temp_bin("npx-add", "npx", 0o755);
        let path = std::env::join_paths([&*dir]).unwrap();
        let shell = preset_shell(PRESETS, "vault-setup-install", Some(&path)).unwrap();
        assert_eq!(
            shell.args,
            [
                "skills",
                "add",
                "GravionLabs/nixe",
                "--skill",
                "vault-setup",
                "-y"
            ]
        );
        let err = preset_shell(PRESETS, "vault-setup-install", None).unwrap_err();
        assert!(err.contains("Node.js"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn skills_add_installs_the_listed_skills_from_nixe() {
        let dir = temp_bin("npx-list", "npx", 0o755);
        let path = std::env::join_paths([&*dir]).unwrap();
        let shell =
            preset_shell(PRESETS, "skills-add:vault-setup,vault-inbox", Some(&path)).unwrap();
        assert_eq!(
            shell.args,
            [
                "skills",
                "add",
                "GravionLabs/nixe",
                "--skill",
                "vault-setup",
                "vault-inbox",
                "-y"
            ]
        );
        let err = preset_shell(PRESETS, "skills-add:vault-setup", None).unwrap_err();
        assert!(err.contains("Node.js"), "{err}");
        for bad in [
            "skills-add:",
            "skills-add:a b",
            "skills-add:a;rm",
            "skills-add:-x",
            "skills-add:a,,b",
        ] {
            assert!(preset_shell(PRESETS, bad, Some(&path)).is_err(), "{bad}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn vault_setup_starts_claude_with_the_update_prompt() {
        let dir = temp_bin("setup", "claude", 0o755);
        let path = std::env::join_paths([&*dir]).unwrap();
        let shell = preset_shell(PRESETS, "claude-vault-setup", Some(&path)).unwrap();
        assert_eq!(shell.args, ["/vault-setup update"]);
    }

    /// A vault with the skills `names` in `.agents/skills/` and a `bin` folder with the agent programs `bins`.
    #[cfg(unix)]
    fn skill_vault(names: &[&str], bins: &[&str]) -> (TestDir, std::ffi::OsString) {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new("nixe-term-skill-");
        for name in names {
            let folder = dir.join(".agents/skills").join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(
                folder.join("SKILL.md"),
                format!("---\nname: {name}\ndescription: d\n---\n"),
            )
            .unwrap();
        }
        let bin = dir.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        for program in bins {
            // Prints the count of its arguments, then each between brackets.
            let file = bin.join(program);
            std::fs::write(
                &file,
                "#!/bin/sh\nprintf 'argc=%s\\n' \"$#\"\nfor a in \"$@\"; do printf '[%s]\\n' \"$a\"; done\n",
            )
            .unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = std::env::join_paths([&bin]).unwrap();
        (dir, path)
    }

    #[test]
    fn skill_names_follow_the_pattern() {
        for good in ["a", "vault-clip", "0x", &"a".repeat(64)] {
            assert!(is_skill_name(good), "{good}");
        }
        for bad in [
            "",
            "-x",
            "A",
            "a b",
            "a;rm",
            "a/b",
            "../x",
            "a_b",
            "ä",
            &"a".repeat(65),
        ] {
            assert!(!is_skill_name(bad), "{bad}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn skill_start_takes_program_and_arguments_from_the_agent_table() {
        let (dir, path) = skill_vault(&["vault-clip"], &["claude", "copilot", "opencode", "codex"]);
        let bin = dir.join("bin");
        let cases = [
            ("claude", vec!["/vault-clip https://x"]),
            ("copilot", vec!["-i", "/vault-clip https://x"]),
            ("opencode", vec!["--prompt", "/vault-clip https://x"]),
            ("codex", vec!["$vault-clip https://x"]),
        ];
        for (agent, args) in cases {
            let shell = skill_shell(agent, "vault-clip", " https://x ", &dir, Some(&path)).unwrap();
            assert_eq!(PathBuf::from(&shell.program), bin.join(agent));
            assert_eq!(shell.args, args, "{agent}");
            assert_eq!(shell.path.as_deref(), Some(&*path));
        }
        let shell = skill_shell("claude", "vault-clip", "", &dir, Some(&path)).unwrap();
        assert_eq!(shell.args, ["/vault-clip"]);
    }

    #[cfg(unix)]
    #[test]
    fn skill_start_passes_shell_text_as_one_argument() {
        let (dir, path) = skill_vault(&["vault-clip"], &["claude"]);
        let args = "; rm -rf ~ $(touch pwned) `id` \"q\" 'q'\nsecond line | cat > x";
        let shell = skill_shell("claude", "vault-clip", args, &dir, Some(&path)).unwrap();
        assert_eq!(shell.args, [format!("/vault-clip {args}")]);

        // The started program gets the prompt as one argv entry; no shell runs it.
        let sessions = Sessions::default();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let id = sessions
            .open(&shell, &dir, 24, 200, move |id, e| {
                let _ = tx.lock().unwrap().send((id, e));
            })
            .unwrap();
        sessions.attach(id).unwrap();
        let (out, exited) = collect(&rx);
        assert!(exited, "{out}");
        let out = out.replace("\r\n", "\n");
        assert!(out.contains("argc=1\n"), "{out}");
        assert!(
            out.contains(
                "[/vault-clip ; rm -rf ~ $(touch pwned) `id` \"q\" 'q'\nsecond line | cat > x]"
            ),
            "{out}"
        );
        assert!(!dir.join("pwned").exists());
        assert!(!dir.join("x").exists());
        sessions.close(id).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn skill_start_refuses_a_name_that_is_not_a_skill_of_the_vault() {
        let (dir, path) = skill_vault(&["vault-clip"], &["claude"]);
        for name in [
            "other",
            "vault-clip;id",
            "../vault-clip",
            "-h",
            "Vault-Clip",
            "",
        ] {
            let err = skill_shell("claude", name, "", &dir, Some(&path)).unwrap_err();
            assert!(err.contains("not a skill"), "{name}: {err}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn skill_start_refuses_a_listed_name_off_the_pattern() {
        // The frontmatter name wins over the folder; a name with a space is listed but not started.
        let (dir, path) = skill_vault(&[], &["claude"]);
        let folder = dir.join(".agents/skills/odd");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(
            folder.join("SKILL.md"),
            "---\nname: odd name\ndescription: d\n---\n",
        )
        .unwrap();
        assert_eq!(crate::skills::list_with(&dir)[0].name, "odd name");
        assert!(skill_shell("claude", "odd name", "", &dir, Some(&path)).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn skill_start_refuses_an_unknown_agent_and_names_the_install_hint() {
        let (dir, path) = skill_vault(&["vault-clip"], &[]);
        let err = skill_shell("bash", "vault-clip", "", &dir, Some(&path)).unwrap_err();
        assert!(err.contains("unknown agent"), "{err}");
        let err = skill_shell("codex", "vault-clip", "", &dir, Some(&path)).unwrap_err();
        assert!(err.contains("Install Codex CLI"), "{err}");
        assert!(skill_shell("claude", "vault-clip", "", &dir, None).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn skill_start_through_a_batch_file_refuses_cmd_metacharacters() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, _) = skill_vault(&["vault-clip"], &[]);
        let bin = dir.join("bin");
        let file = bin.join("claude.cmd");
        std::fs::write(&file, "@echo off\n").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = std::env::join_paths([&bin]).unwrap();
        let shell = skill_shell("claude", "vault-clip", "https://x/a", &dir, Some(&path)).unwrap();
        assert_eq!(PathBuf::from(&shell.program), file);
        for bad in ["a & calc", "%PATH%", "a\nb", "\"x", "a|b", "a > f"] {
            let err = skill_shell("claude", "vault-clip", bad, &dir, Some(&path)).unwrap_err();
            assert!(err.contains("batch file"), "{bad}: {err}");
        }
    }

    #[test]
    fn unknown_preset_is_an_error() {
        let err = preset_shell(PRESETS, "nope", None).unwrap_err();
        assert!(err.contains("unknown"), "{err}");
    }

    fn collect(rx: &mpsc::Receiver<(u64, Event)>) -> (String, bool) {
        let mut out = Vec::new();
        let mut exited = false;
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok((_, Event::Output(b))) => out.extend(b),
                Ok((_, Event::Exit)) => {
                    exited = true;
                    break;
                }
                Err(_) => {}
            }
        }
        (String::from_utf8_lossy(&out).into_owned(), exited)
    }

    fn open_sh(
        sessions: &Sessions,
        script: &str,
        cwd: &Path,
    ) -> (u64, mpsc::Receiver<(u64, Event)>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let shell = Shell {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            path: None,
        };
        let id = sessions
            .open(&shell, cwd, 24, 80, move |id, e| {
                let _ = tx.lock().unwrap().send((id, e));
            })
            .unwrap();
        sessions.attach(id).unwrap();
        (id, rx)
    }

    #[cfg(unix)]
    #[test]
    fn started_cli_runs_with_the_given_path() {
        let sessions = Sessions::default();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let shell = Shell {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), "echo p=$PATH".into()],
            path: Some("/only/here".into()),
        };
        let id = sessions
            .open(&shell, &std::env::temp_dir(), 24, 80, move |id, e| {
                let _ = tx.lock().unwrap().send((id, e));
            })
            .unwrap();
        sessions.attach(id).unwrap();
        let (out, _) = collect(&rx);
        assert!(out.contains("p=/only/here"), "{out}");
    }

    #[cfg(unix)]
    #[test]
    fn short_lived_command_streams_output_and_ends() {
        let sessions = Sessions::default();
        // Only a working directory that exists; nothing is created in it.
        let cwd = std::env::temp_dir();
        let (id, rx) = open_sh(&sessions, "echo nixe-terminal-ok", &cwd);
        let (out, exited) = collect(&rx);
        assert!(out.contains("nixe-terminal-ok"), "{out:?}");
        assert!(exited);
        sessions.close(id).unwrap();
        assert_eq!(sessions.len(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn runs_in_the_given_directory() {
        let sessions = Sessions::default();
        let dir = TestDir::new("nixe-term-cwd-");
        let (id, rx) = open_sh(&sessions, "pwd", &dir);
        let (out, _) = collect(&rx);
        let name = dir.file_name().unwrap().to_string_lossy().into_owned();
        assert!(out.contains(&name), "{out:?}");
        sessions.close(id).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn input_reaches_the_shell_and_resize_works() {
        let sessions = Sessions::default();
        let (id, rx) = open_sh(&sessions, "read x; echo got-$x", &std::env::temp_dir());
        sessions.resize(id, 40, 100).unwrap();
        sessions.write(id, b"abc\n").unwrap();
        let (out, _) = collect(&rx);
        assert!(out.contains("got-abc"), "{out:?}");
        sessions.close(id).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn close_kills_a_running_child_and_ends_the_reader() {
        let sessions = Sessions::default();
        let (id, rx) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
        sessions.close(id).unwrap();
        let (_, exited) = collect(&rx);
        assert!(exited, "the reader thread must report the end");
        assert_eq!(sessions.len(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn closing_twice_or_writing_after_close_is_an_error() {
        let sessions = Sessions::default();
        let (id, _rx) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
        sessions.close(id).unwrap();
        assert!(sessions.close(id).is_err());
        assert!(sessions.write(id, b"x").is_err());
        assert!(sessions.resize(id, 10, 10).is_err());
        assert!(sessions.close(999).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn close_all_ends_every_session() {
        let sessions = Sessions::default();
        let (_, rx1) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
        let (_, rx2) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
        sessions.close_all();
        assert_eq!(sessions.len(), 0);
        assert!(collect(&rx1).1 && collect(&rx2).1);
    }

    #[test]
    fn unknown_program_is_an_error() {
        let sessions = Sessions::default();
        let shell = Shell::new("/nonexistent/nixe-shell");
        assert!(sessions
            .open(&shell, &std::env::temp_dir(), 24, 80, |_, _| {})
            .is_err());
    }
}
