//! The log file of the Rust core (#410): `log` is the facade, `tauri-plugin-log` writes
//! `nixe.log` in the log directory of the platform (`log_directory`) and rotates it by size.
//! The headless `nixe export` and the CLI keep writing to stderr. A token, a password or note
//! text is never logged; `redact` takes a token of a URL or header out of every line.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use crate::command_error::CommandError;
use log::LevelFilter;
use regex::Regex;
use tauri_plugin_log::{fern, RotationStrategy, Target, TargetKind};

/// Name of the log file without its extension (the plugin adds `.log`).
pub const LOG_FILE: &str = "nixe";
/// A log file rotates when it grows past this many bytes.
pub const MAX_FILE_BYTES: u128 = 2 * 1024 * 1024;
/// The number of rotated files kept next to the current one.
pub const KEEP_FILES: usize = 3;
/// The environment variable that sets the level (`error`, `warn`, `info`, `debug`).
pub const LEVEL_ENV: &str = "NIXE_LOG";
/// The key of the app settings file that sets the level.
pub const LEVEL_SETTING: &str = "logLevel";
/// Longest error text that the frontend may hand over to the log.
const MAX_REPORT: usize = 2000;

/// The kind of system, as far as the place of the log depends on it.
#[derive(Clone, Copy)]
pub enum Platform {
    Desktop,
    Android,
    Ios,
}

const PLATFORM: Platform = if cfg!(target_os = "ios") {
    Platform::Ios
} else if cfg!(target_os = "android") {
    Platform::Android
} else {
    Platform::Desktop
};

/// The directory of the log, from the log and the cache directory of the app. iOS backs up
/// `app_log_dir` (it is below `Library/Application Support`), so the iPhone logs below the
/// cache directory, which is left out of backups.
pub fn log_directory(
    platform: Platform,
    app_log: Option<PathBuf>,
    app_cache: Option<PathBuf>,
) -> Option<PathBuf> {
    match platform {
        Platform::Desktop | Platform::Android => app_log,
        Platform::Ios => app_cache.map(|dir| dir.join("logs")),
    }
}

/// `log_directory` of this build and app.
fn log_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    let path = app.path();
    log_directory(PLATFORM, path.app_log_dir().ok(), path.app_cache_dir().ok())
}

/// A URL up to the `@` of its login. Greedy: a password may hold a `/` or an `@`.
static URL_LOGIN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"://\S*@").expect("a valid pattern"));
/// An `Authorization` header, and `Proxy-Authorization`, up to the end of its line.
static AUTH_HEADER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(authorization["']?\s*[:=]\s*).+"#).expect("a valid pattern")
});
/// A token of GitHub, wherever it stands.
static GITHUB_TOKEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+").expect("a valid pattern")
});

/// `text` without the login of a URL, the value of an authorization header and GitHub tokens.
fn redact(text: &str) -> String {
    let text = URL_LOGIN.replace_all(text, "://***@");
    let text = AUTH_HEADER.replace_all(&text, "${1}***");
    GITHUB_TOKEN.replace_all(&text, "***").into_owned()
}

/// One line of the log: date and time (UTC), target, level and the redacted message.
fn format_line(out: fern::FormatCallback, message: &std::fmt::Arguments, record: &log::Record) {
    out.finish(format_args!(
        "{}[{}][{}] {}",
        chrono::Utc::now().format("[%Y-%m-%d][%H:%M:%S]"),
        record.target(),
        record.level(),
        redact(&message.to_string())
    ));
}

/// The log plugin that writes to `file`, rotated by size.
fn build_plugin(file: TargetKind) -> tauri::plugin::TauriPlugin<tauri::Wry> {
    // Stderr (logcat on Android, the system log on iOS) only in a debug build: the headless
    // `nixe export` keeps its stderr as it is.
    let mut targets = vec![Target::new(file)];
    if cfg!(debug_assertions) {
        targets.push(Target::new(TargetKind::Stderr));
    }
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .targets(targets)
        // The default line of the plugin on a phone has neither time nor level.
        .format(format_line)
        .rotation_strategy(RotationStrategy::KeepSome(KEEP_FILES))
        .max_file_size(MAX_FILE_BYTES)
        // Everything passes the plugin; `log_start` lowers the level to the one in effect.
        .level(log::LevelFilter::Debug)
        .build()
}

/// The log plugin of the desktop: `nixe.log` in the app log directory.
#[cfg(desktop)]
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    build_plugin(TargetKind::LogDir {
        file_name: Some(LOG_FILE.into()),
    })
}

/// Registers the log plugin of a phone. It needs the app for the directory, so `log_start`
/// does it, in `setup`. A directory or file that cannot be created or opened leaves the app without a log:
/// added to the builder instead, the plugin would fail the start.
#[cfg(mobile)]
fn register(app: &tauri::AppHandle) {
    let Some(path) = log_dir(app) else {
        return;
    };
    let file = TargetKind::Folder {
        path,
        file_name: Some(LOG_FILE.into()),
    };
    if let Err(e) = app.plugin(build_plugin(file)) {
        // There is no log to tell; a debug build shows it in logcat or the system log.
        if cfg!(debug_assertions) {
            eprintln!("nixe: no log file: {e}");
        }
    }
}

/// Sets the level (`NIXE_LOG`, the `logLevel` setting, else info) and logs the start. On a phone
/// it starts the log first.
pub fn log_start(app: &tauri::AppHandle) {
    use tauri::Manager;
    #[cfg(mobile)]
    register(app);
    let dir = app.path().app_config_dir().ok();
    let settings = dir
        .as_deref()
        .and_then(|d| crate::settings::read_settings(d).ok().flatten());
    let env = std::env::var(LEVEL_ENV).ok();
    let level = resolve_level(env.as_deref(), settings.as_deref());
    log::set_max_level(level);
    let path =
        |p: Option<std::path::PathBuf>| p.map_or_else(|| "?".into(), |p| crate::path_to_string(&p));
    log::info!(
        "nixe {} on {} {}, log level {level}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    log::info!(
        "config directory {}, data directory {}, log directory {}",
        path(dir),
        path(app.path().app_data_dir().ok()),
        path(log_dir(app))
    );
}

/// The level of a name; only the four levels of the log are known.
pub fn parse_level(name: &str) -> Option<LevelFilter> {
    match name.trim().to_ascii_lowercase().as_str() {
        "error" => Some(LevelFilter::Error),
        "warn" | "warning" => Some(LevelFilter::Warn),
        "info" => Some(LevelFilter::Info),
        "debug" => Some(LevelFilter::Debug),
        _ => None,
    }
}

/// The level in effect: `NIXE_LOG` wins over the `logLevel` of the settings file; info otherwise.
pub fn resolve_level(env: Option<&str>, settings: Option<&str>) -> LevelFilter {
    let from_setting = settings
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .and_then(|v| v.get(LEVEL_SETTING)?.as_str().and_then(parse_level));
    env.and_then(parse_level)
        .or(from_setting)
        .unwrap_or(LevelFilter::Info)
}

/// The level that a change of the setting puts in effect: `NIXE_LOG` still wins, as at the start.
pub fn effective_level(env: Option<&str>, chosen: &str) -> Result<LevelFilter, String> {
    let chosen = parse_level(chosen).ok_or_else(|| format!("unknown log level: {chosen}"))?;
    Ok(env.and_then(parse_level).unwrap_or(chosen))
}

/// The last `count` lines of `text` (all of it when it has fewer), without a trailing newline.
pub fn tail_lines(text: &str, count: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(count)..].join("\n")
}

/// The path of the current log file inside the log directory.
pub fn log_file(dir: &Path) -> PathBuf {
    dir.join(format!("{LOG_FILE}.log"))
}

/// The log file as text; only its last `max_lines` lines. Empty while nothing is written yet,
/// and when the file cannot be read: the app then runs without a log.
pub fn read_log(dir: &Path, max_lines: Option<usize>) -> String {
    let Ok(bytes) = std::fs::read(log_file(dir)) else {
        return String::new();
    };
    let text = String::from_utf8_lossy(&bytes).into_owned();
    match max_lines {
        Some(n) => tail_lines(&text, n),
        None => text,
    }
}

/// The path of `nixe.log`; the frontend reveals it and names its folder.
#[tauri::command]
pub fn log_path(app: tauri::AppHandle) -> Result<String, CommandError> {
    let dir = log_dir(&app).ok_or("no log directory")?;
    Ok(crate::path_to_string(&log_file(&dir)))
}

/// The text of `nixe.log`, newest lines last; `lines` keeps only the last ones.
#[tauri::command]
pub fn log_read(app: tauri::AppHandle, lines: Option<usize>) -> Result<String, CommandError> {
    Ok(log_dir(&app).map_or_else(String::new, |dir| read_log(&dir, lines)))
}

/// Applies the level of the setting at once, without a restart; returns the level in effect.
#[tauri::command]
pub fn log_set_level(level: String) -> Result<String, CommandError> {
    let env = std::env::var(LEVEL_ENV).ok();
    let effective = effective_level(env.as_deref(), &level)?;
    // The page sets the level again at every start; only a change is worth a line.
    if log::max_level() != effective {
        log::set_max_level(effective);
        log::info!("log level {effective}");
    }
    Ok(effective.to_string().to_ascii_lowercase())
}

/// The text of a failed command for the log: one line, bounded.
fn one_line(text: &str) -> String {
    // Before the cut, which could take the `@` that ends a login and keep the token.
    let flat: String = redact(text)
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    if flat.chars().count() > MAX_REPORT {
        let cut: String = flat.chars().take(MAX_REPORT).collect();
        format!("{cut}…")
    } else {
        flat
    }
}

/// Logs a Tauri command that failed: its name and its error text.
pub fn command_failed(command: &str, error: &str) {
    log::error!("command {} failed: {}", one_line(command), one_line(error));
}

/// The frontend reports a command that failed, so each one is in the log with its name.
#[tauri::command]
pub fn log_command_error(command: String, error: String) {
    command_failed(&command, &error);
}

/// Logs one line from the frontend (#411): `console.error`, `console.warn`, uncaught errors and
/// the toast of an error. The level is one of the four; any other counts as `info`.
pub fn frontend_line(level: &str, message: &str) {
    let level = match level.trim().to_ascii_lowercase().as_str() {
        "error" => log::Level::Error,
        "warn" | "warning" => log::Level::Warn,
        "debug" => log::Level::Debug,
        _ => log::Level::Info,
    };
    log::log!(level, "frontend: {}", one_line(message));
}

/// The frontend writes a line into the log.
#[tauri::command]
pub fn log_write(level: String, message: String) {
    frontend_line(&level, &message);
}

#[cfg(test)]
pub(crate) mod capture {
    //! A logger for tests: it keeps every record in memory.
    use std::sync::{Mutex, Once};

    static LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());
    static INIT: Once = Once::new();
    struct Capture;

    impl log::Log for Capture {
        fn enabled(&self, _: &log::Metadata) -> bool {
            true
        }
        fn log(&self, record: &log::Record) {
            LINES
                .lock()
                .unwrap()
                .push(format!("{} {}", record.level(), record.args()));
        }
        fn flush(&self) {}
    }

    /// Installs the logger (once per test process) and returns the lines logged so far.
    pub fn install() {
        INIT.call_once(|| {
            let _ = log::set_logger(&Capture);
            log::set_max_level(log::LevelFilter::Debug);
        });
    }

    pub fn lines() -> Vec<String> {
        LINES.lock().unwrap().clone()
    }

    /// Whether any logged line contains `needle`.
    pub fn contains(needle: &str) -> bool {
        lines().iter().any(|l| l.contains(needle))
    }
}

#[cfg(test)]
mod tests;
