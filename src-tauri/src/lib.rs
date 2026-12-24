#[cfg(desktop)]
use std::io::{IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use notify::RecursiveMode;
use tauri::{AppHandle, Emitter, Manager};

mod access;
pub mod android_tls;
mod appearance;
mod asset;
mod attachments;
mod bases;
mod bookmarks;
mod capture;
#[cfg(desktop)]
mod capture_app;
mod searches;
/// Mobile has no global shortcut or capture window; the commands exist so the handler list is shared.
#[cfg(not(desktop))]
mod capture_app {
    const UNSUPPORTED: &str = "capture is not available on mobile";

    #[tauri::command]
    pub fn capture_save(_text: String) -> Result<String, crate::command_error::CommandError> {
        Err(UNSUPPORTED.into())
    }
    #[tauri::command]
    pub fn capture_save_link(_url: String) -> Result<(), crate::command_error::CommandError> {
        Err(UNSUPPORTED.into())
    }
    #[tauri::command]
    pub fn capture_note_names() -> Vec<String> {
        Vec::new()
    }
    #[tauri::command]
    pub fn capture_link_title(_url: String) -> Option<String> {
        None
    }
    #[tauri::command]
    pub fn capture_hide() {}
    #[tauri::command]
    pub fn capture_apply() -> Result<(), crate::command_error::CommandError> {
        Ok(())
    }
}
#[cfg(desktop)]
pub mod cli;
#[cfg(desktop)]
pub mod cli_export;
#[cfg(desktop)]
mod cli_install;
#[cfg(desktop)]
mod cli_vault;
#[cfg(desktop)]
mod cli_write;
mod command_error;
#[macro_use]
mod commands;
mod conflict;
mod credentials;
#[cfg(desktop)]
mod daily;
mod diacritics;
mod epub;
mod fileops;
mod folds;
mod git;
mod gitclone;
mod gitprovider;
mod gitsync;
mod highlights;
mod inbox_note;
mod index;
mod links;
mod logging;
mod login_path;
#[cfg(desktop)]
pub mod mcp;
#[cfg(desktop)]
mod mcp_write;
#[cfg(desktop)]
mod menu;
mod moment;
#[cfg(desktop)]
mod native_host;
mod navigation;
mod open;
mod pdf;
#[cfg(desktop)]
mod pdf_print;
mod photo;
mod piped;
mod plugins;
mod reading;
mod review;
mod rooted;
#[cfg(desktop)]
mod scripts;
mod settings;
mod site;
#[cfg(desktop)]
mod skills;
#[cfg(target_os = "android")]
mod system_bars;
#[cfg(desktop)]
mod terminal;
#[cfg(test)]
mod test_dir;
#[cfg(test)]
mod test_url;
mod tree;
mod vault;
mod watcher;
pub mod workspace;
mod write;

#[cfg(mobile)]
use links::share::clip::clip_shared_links;

/// The identifier of `tauri.conf.json`, for the directories that are needed without a running app.
const APP_IDENTIFIER: &str = "dev.nixe.app";

/// Event telling the frontend that a file or folder is waiting in `take_pending_file`.
const OPEN_FILE_EVENT: &str = "open-file-requested";
/// Event telling the frontend that a `nixe export` waits in `take_pending_export`.
#[cfg(desktop)]
const EXPORT_EVENT: &str = "export-requested";
/// Event emitted when the watched file changed on disk (payload: path).
const FILE_CHANGED_EVENT: &str = "file-changed";
/// A file or folder appeared, went or moved in a further root of the workspace (#568).
const ROOTS_CHANGED_EVENT: &str = "roots-changed";

#[derive(Default)]
struct AppState {
    /// File or folder requested via CLI argument, OS file association or a second instance.
    pending_file: Mutex<Option<String>>,
    /// Export requested by `nixe export`.
    #[cfg(desktop)]
    pending_export: Mutex<Option<cli_export::ExportRequest>>,
    /// The process runs only for a `nixe export` into a file: `finish_export` ends it.
    #[cfg(desktop)]
    headless_export: std::sync::atomic::AtomicBool,
    watcher: Mutex<Option<watcher::Watch>>,
    /// Watches the further roots of the workspace so the file tree follows the disk (#568).
    roots_watcher: Mutex<Option<watcher::Watch>>,
    /// Vault root last returned by `find_vault_root`; notes below it may be written.
    vault_root: Mutex<Option<PathBuf>>,
    /// Note last passed to `watch_file` (the open one); it and its siblings may be written.
    open_file: Mutex<Option<PathBuf>>,
    /// Set by `git_clone_cancel`; stops the running clone (#78).
    clone_cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

/// Paths are handed to the frontend with forward slashes on every platform.
fn path_to_string(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Reads piped Markdown into `piped::file_path()`. Does nothing for a terminal stdin. True when
/// this process stored content, which its start must then keep.
#[cfg(desktop)]
fn capture_stdin(args: &[String]) -> bool {
    if !args.iter().skip(1).any(|arg| arg == "-") || std::io::stdin().is_terminal() {
        return false;
    }
    let mut content = Vec::new();
    if std::io::stdin().read_to_end(&mut content).is_err() {
        return false;
    }
    let Some(path) = piped::file_path() else {
        eprintln!("nixe: no home directory to keep the piped content in");
        return false;
    };
    // The logger starts later, so the error goes to the terminal that piped the content.
    piped::write(&path, &content)
        .map_err(|e| eprintln!("nixe: piped content not stored: {e}"))
        .is_ok()
}

/// First CLI argument (after the binary) that points to an existing file or folder.
/// `-` stands for the captured stdin content in `piped` (`piped::file_path()`).
fn path_from_args(args: &[String], cwd: &Path, piped: Option<&Path>) -> Option<String> {
    args.iter()
        .skip(1)
        .filter_map(|arg| match arg.as_str() {
            // Only the file itself: a symlink in its place is not followed.
            "-" => piped
                .filter(|path| path.symlink_metadata().is_ok_and(|m| m.is_file()))
                .map(Path::to_path_buf),
            _ if arg.starts_with('-') => None,
            _ => dunce::canonicalize(cwd.join(arg)).ok(),
        })
        .find(|path| path.exists())
        .map(|path| path_to_string(&path))
}

/// What the earlier runs may still open. The first start with grants takes over what the
/// settings of the version before had open.
fn load_access(app: &AppHandle) {
    let Ok(data) = app.path().app_data_dir() else {
        return;
    };
    let home = app.path().home_dir().ok();
    app.state::<access::Access>().set_home(home.as_deref());
    app.state::<access::Access>().load(&data, || {
        let settings = app
            .path()
            .app_config_dir()
            .ok()
            .and_then(|dir| settings::read_settings(&dir).ok().flatten());
        access::from_settings(settings.as_deref(), home.as_deref())
    });
    // A phone has no folder picker: its vaults are in the folders of the app.
    #[cfg(mobile)]
    for dir in [
        app.path().document_dir(),
        app.path().app_data_dir(),
        app.path().app_cache_dir(),
    ]
    .into_iter()
    .flatten()
    {
        app.state::<access::Access>().grant_session_folder(&dir);
    }
}

/// Grants what `nixe export` reads and writes, for this run.
#[cfg(desktop)]
fn grant_export(app: &AppHandle, request: &cli_export::ExportRequest) {
    let access = app.state::<access::Access>();
    let vault = Path::new(&request.vault_root);
    access.grant_session_folder(vault);
    if let Some(out) = &request.out {
        access.grant_output(Path::new(out));
    }
    for note in request.notes.iter().flatten() {
        access.grant_output(Path::new(&note.out));
    }
}

fn queue_file(app: &AppHandle, path: String) {
    commands::access::choose(app, Path::new(&path));
    *app.state::<AppState>().pending_file.lock().unwrap() = Some(path);
    let _ = app.emit(OPEN_FILE_EVENT, ());
}

/// Points libgit2 at the system certificates of Android; a failure is logged and Git goes on.
#[cfg(target_os = "android")]
#[expect(
    unsafe_code,
    reason = "the certificate file is a global option of libgit2"
)]
fn trust_system_certificates(app: &AppHandle) {
    let Some(bundle) = android_tls::system_bundle(app.path().app_data_dir()) else {
        return;
    };
    // SAFETY: only `setup` calls this, before any Git call, so nothing uses libgit2 yet.
    if let Err(e) = unsafe { git2::opts::set_ssl_cert_file(&bundle) } {
        log::warn!("certificate bundle not accepted by libgit2: {e}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before the command line and before any thread: the limits are global to the process.
    gitsync::set_network_timeouts();

    // `nixe search …` and friends answer on the terminal and never start the window.
    #[cfg(desktop)]
    if let Some(code) = cli::try_run() {
        std::process::exit(code);
    }

    // Must happen before the single-instance plugin hands control to a running instance.
    #[cfg(desktop)]
    let captured = capture_stdin(&std::env::args().collect::<Vec<_>>());

    let mut builder = tauri::Builder::default();

    // A headless export stays in this process: it neither hands over to a running Nixe nor
    // takes the capture shortcut and tray of it.
    #[cfg(desktop)]
    let alone = cli_export::runs_alone(cli_export::REQUEST.get());
    // The render of `scripts/link-archive-e2e.mjs`, only in a debug build: it runs alone as well.
    #[cfg(all(desktop, debug_assertions))]
    let render_e2e = links::render::e2e::Request::from_env();
    #[cfg(all(desktop, debug_assertions))]
    let alone = alone || render_e2e.is_some();
    #[cfg(all(desktop, debug_assertions))]
    let renders_only = render_e2e.is_some();

    #[cfg(desktop)]
    if !alone {
        // Must be the first plugin: forwards files from a second launch.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if argv.get(1).is_some_and(|a| a == "export") {
                // A running window opens the print dialog of a PDF without `--out`; the new process
                // ends at once. An export into a file never gets here (`cli_export::runs_alone`).
                let request = cli::data_dir().and_then(|data| {
                    cli::parse_export(&argv[2..], Path::new(&cwd), &data, false)
                        .map_err(|e| log::warn!("export from a second launch refused: {e:?}"))
                        .ok()
                });
                if let Some(request) = request {
                    grant_export(app, &request);
                    *app.state::<AppState>().pending_export.lock().unwrap() = Some(request);
                    let _ = app.emit(EXPORT_EVENT, ());
                }
            } else if let Some(path) =
                path_from_args(&argv, Path::new(&cwd), piped::file_path().as_deref())
            {
                queue_file(app, path);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }

    builder = builder
        .register_asynchronous_uri_scheme_protocol("asset", asset::handle)
        .plugin(navigation::plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .manage(access::Access::default())
        .manage(index::commands::IndexState::default());

    // The code of the confirmed plugins (ADR 0023): the phones run no plugin. The helix plugin
    // registers the updater itself (twice is an error). It checks only when the user asks (frontend
    // `check()`); nothing runs at startup.
    #[cfg(desktop)]
    {
        builder = builder
            .register_asynchronous_uri_scheme_protocol(plugins::code::SCHEME, plugins::code::handle)
            .manage(terminal::Sessions::default())
            .manage(scripts::Scripts::default())
            .plugin(tauri_plugin_helix::init())
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_clipboard_manager::init())
            .plugin(capture_app::plugin());
    }

    #[cfg(desktop)]
    {
        builder = builder
            .menu(|app| menu::build(app, settings::app_language(app)))
            .on_menu_event(|app, event| {
                #[cfg(target_os = "macos")]
                if event.id().as_ref() == menu::INSTALL_CLI_ID {
                    return cli_install::run(app);
                }
                if event.id().as_ref() == menu::INSTALL_BROWSER_ID {
                    return cli_install::run_browser_support(app);
                }
                menu::forward_event(app, event.id().as_ref())
            });
    }

    #[cfg(desktop)]
    let builder = builder.plugin(logging::plugin());

    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(credentials::android_plugin())
        .plugin(system_bars::plugin());

    // The system back of the phone ends the app from the start screen (#1531).
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_process::init());

    let builder = builder.setup(move |app| {
        logging::log_start(app.handle());
        commands::access::observe_choices(app.handle());
        load_access(app.handle());
        // The login shell may take seconds to print its `PATH`: ask before the vault opens, whose
        // folder triggers look programs up in it (#1649).
        #[cfg(desktop)]
        std::thread::spawn(login_path::login_path);
        #[cfg(target_os = "android")]
        trust_system_certificates(app.handle());
        let cwd = std::env::current_dir().unwrap_or_default();
        let args: Vec<String> = std::env::args().collect();
        let piped = piped::file_path();
        // Only the primary instance gets here (a second one ends in the single-instance plugin):
        // without content of its own, what an earlier run left goes.
        #[cfg(desktop)]
        if !alone && !captured {
            if let Some(piped) = &piped {
                piped::remove(piped);
            }
        }
        #[cfg(desktop)]
        if let Some(request) = cli_export::REQUEST.get() {
            let state = app.state::<AppState>();
            state
                .headless_export
                .store(request.headless, std::sync::atomic::Ordering::SeqCst);
            grant_export(app.handle(), request);
            *state.pending_export.lock().unwrap() = Some(request.clone());
            if request.headless {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
        } else if let Some(path) = path_from_args(&args, &cwd, piped.as_deref()) {
            queue_file(app.handle(), path);
        }
        #[cfg(not(desktop))]
        if let Some(path) = path_from_args(&args, &cwd, piped.as_deref()) {
            queue_file(app.handle(), path);
        }
        #[cfg(all(desktop, debug_assertions))]
        if let Some(request) = render_e2e.clone() {
            links::render::e2e::start(app.handle(), request);
        }
        // The archive copies of the links saved in the app; what the last run left is taken up.
        #[cfg(desktop)]
        if !alone {
            if let Err(e) = links::queue::start(app.handle()) {
                log::warn!("link archive queue not started: {e}");
            }
        }
        // A shortcut that cannot be registered leaves capture off; the settings page shows why.
        #[cfg(desktop)]
        if !alone {
            if let Err(e) = capture_app::apply(app.handle()) {
                log::warn!("capture shortcut not registered: {e}");
            }
        }
        Ok(())
    });

    let builder = builder.invoke_handler(command_handler![]);

    let context = tauri::generate_context!();
    // The command line render has no main window.
    #[cfg(all(desktop, debug_assertions))]
    let context = {
        let mut context = context;
        if renders_only {
            context.config_mut().app.windows.clear();
        }
        context
    };

    let app = builder.build(context).expect("error while building nixe");

    app.run(move |_app, _event| {
        // Without a main window the app would end with the first render window; the render ends it.
        #[cfg(all(desktop, debug_assertions))]
        if let tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } = &_event
        {
            if renders_only {
                api.prevent_exit();
            }
        }
        // No child process outlives the app.
        #[cfg(desktop)]
        if let tauri::RunEvent::Exit = &_event {
            if let Some(sessions) = _app.try_state::<terminal::Sessions>() {
                sessions.close_all();
            }
            // Running scripts are asked to stop: the runner then ends the process tree of the agent.
            if let Some(scripts) = _app.try_state::<scripts::Scripts>() {
                scripts.stop_all();
            }
        }
        // Piped content does not outlive the app. A headless export leaves that of a running one.
        #[cfg(desktop)]
        if let tauri::RunEvent::Exit = &_event {
            if !alone {
                if let Some(piped) = piped::file_path() {
                    piped::remove(&piped);
                }
            }
        }
        #[cfg(mobile)]
        links::share::clip::clip_on_resume(_app, &_event);
        // macOS delivers files opened via Finder / file association as an event.
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = &_event {
            if let Some(path) = urls.iter().find_map(|url| url.to_file_path().ok()) {
                queue_file(_app, path_to_string(&path));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    fn temp_dir(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-test-{name}-"))
    }

    #[test]
    fn cli_args_resolve_relative_files() {
        let root = temp_dir("args");
        fs::write(root.join("README.md"), "# hi").unwrap();
        let args = vec![
            "nixe".into(),
            "--verbose".into(),
            "missing.md".into(),
            "README.md".into(),
        ];
        assert_eq!(
            path_from_args(&args, &root, None),
            Some(path_to_string(&root.join("README.md")))
        );
        let args = vec!["nixe".into(), ".".into()];
        assert_eq!(
            path_from_args(&args, &root, None),
            Some(path_to_string(&root))
        );
    }

    #[test]
    fn dash_argument_resolves_to_captured_stdin() {
        let root = temp_dir("stdin");
        let args = vec!["nixe".into(), "-".into()];
        let file = root.join("nixe-stdin/stdin.md");
        assert_eq!(path_from_args(&args, &root, Some(&file)), None);
        piped::write(&file, b"# piped").unwrap();
        assert_eq!(
            path_from_args(&args, &root, Some(&file)),
            Some(path_to_string(&file))
        );
        assert_eq!(path_from_args(&args, &root, None), None);
    }

    #[cfg(unix)]
    #[test]
    fn dash_argument_does_not_follow_a_symlink() {
        let root = temp_dir("stdin-link");
        let target = root.join("secret.md");
        fs::write(&target, "secret").unwrap();
        let file = root.join("stdin.md");
        std::os::unix::fs::symlink(&target, &file).unwrap();
        let args = vec!["nixe".into(), "-".into()];
        assert_eq!(path_from_args(&args, &root, Some(&file)), None);
    }
}
