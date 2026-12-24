//! `nixe native-host`: the Native Messaging host of the browser extension (#513). The browser
//! starts it and talks to it over stdin/stdout: every message is a 32-bit length in native byte
//! order followed by that many bytes of UTF-8 JSON. Nothing but frames may go to stdout.
//!
//! Messages in:
//! - `{type: "clip", url, title?, html?, tags?, folder?, vault?}` saves a link note
//!   (like `nixe clip`) and answers `{ok: true, path, created, vault}`;
//! - `{type: "vaults"}` answers `{ok: true, vaults: [{name, path, folder, folders}]}`.
//!
//! Anything else answers `{ok: false, error}`. The host only writes into the vaults the app
//! knows (the folders of the saved workspaces) and only below their links folder: the page and
//! the extension are not trusted.

use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{json, Value};

use crate::cli::CliError;
use crate::links::{self, fetch, ClipRequest, Source, DEFAULT_FOLDER};
use crate::vault::config::Config;
use crate::workspace::{self, Locations};

/// The name the browsers know the host by.
pub const HOST_NAME: &str = "app.gravionlabs.nixe";

/// Largest incoming message; a bigger one ends the conversation (it cannot be skipped safely).
pub const MAX_MESSAGE_BYTES: usize = 8 * 1024 * 1024;

/// Chromium extension IDs (Chrome, Edge, Brave) that may start the host.
pub const ALLOWED_CHROMIUM_EXTENSIONS: &[&str] = &["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"];

/// The Firefox extension ID(s) that may start the host.
pub const ALLOWED_FIREFOX_EXTENSIONS: &[&str] = &["clipper@nixe.gravionlabs.app"];

const DESCRIPTION: &str = "Nixe: save the current page as a link note";

#[derive(Debug)]
pub enum FrameError {
    /// The announced length is over [`MAX_MESSAGE_BYTES`].
    TooLarge(usize),
    /// The stream ended inside a frame.
    Truncated,
    Io(io::Error),
}

/// Reads one frame. `Ok(None)` when the stream ends before the first byte of a frame (the
/// browser closed the port). Split reads are fine: the bytes are read until the frame is full.
pub fn read_frame(input: &mut dyn Read) -> Result<Option<Vec<u8>>, FrameError> {
    let mut len = [0u8; 4];
    let mut got = 0;
    while got < len.len() {
        match input.read(&mut len[got..]) {
            Ok(0) if got == 0 => return Ok(None),
            Ok(0) => return Err(FrameError::Truncated),
            Ok(n) => got += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(FrameError::Io(e)),
        }
    }
    let len = u32::from_ne_bytes(len) as usize;
    if len > MAX_MESSAGE_BYTES {
        return Err(FrameError::TooLarge(len));
    }
    let mut body = vec![0u8; len];
    input.read_exact(&mut body).map_err(|e| match e.kind() {
        io::ErrorKind::UnexpectedEof => FrameError::Truncated,
        _ => FrameError::Io(e),
    })?;
    Ok(Some(body))
}

pub fn write_frame(out: &mut dyn Write, value: &Value) -> io::Result<()> {
    let body = serde_json::to_vec(value).map_err(io::Error::other)?;
    let len = u32::try_from(body.len()).map_err(io::Error::other)?;
    out.write_all(&len.to_ne_bytes())?;
    out.write_all(&body)?;
    out.flush()
}

fn failure(error: impl std::fmt::Display) -> Value {
    json!({"ok": false, "error": error.to_string()})
}

/// A folder of a vault the host may write to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnownVault {
    pub name: String,
    pub path: PathBuf,
}

/// The folders of the saved workspaces, each path once, the existing ones only.
pub fn known_vaults(app_data: &Path) -> Vec<KnownVault> {
    let locations = Locations::from_env().with_own(app_data);
    let mut out: Vec<KnownVault> = Vec::new();
    for name in workspace::list(app_data) {
        let Ok(ws) = workspace::load(app_data, &name, &locations) else {
            continue;
        };
        for root in ws.roots {
            let path = PathBuf::from(&root.path);
            if path.is_dir() && !out.iter().any(|v| v.path == path) {
                out.push(KnownVault {
                    name: root.name,
                    path,
                });
            }
        }
    }
    out
}

fn links_folder(root: &Path) -> String {
    Config::load(root)
        .links_folder()
        .unwrap_or_else(|| DEFAULT_FOLDER.to_string())
}

#[derive(Serialize)]
struct VaultInfo {
    name: String,
    path: String,
    /// The links folder, vault-relative.
    folder: String,
    /// Its sub folders (one level), vault-relative.
    folders: Vec<String>,
}

fn vaults_answer(vaults: &[KnownVault]) -> Value {
    let infos: Vec<VaultInfo> = vaults
        .iter()
        .map(|v| {
            let root = dunce::canonicalize(&v.path).unwrap_or_else(|_| v.path.clone());
            let folder = links_folder(&root);
            let mut folders: Vec<String> = std::fs::read_dir(root.join(&folder))
                .into_iter()
                .flatten()
                .flatten()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| !n.starts_with('.'))
                .map(|n| format!("{folder}/{n}"))
                .collect();
            folders.sort_by_key(|n| n.to_lowercase());
            VaultInfo {
                name: v.name.clone(),
                path: crate::path_to_string(&v.path),
                folder,
                folders,
            }
        })
        .collect();
    json!({"ok": true, "vaults": infos})
}

fn text<'a>(msg: &'a Value, key: &str) -> Result<Option<&'a str>, String> {
    match msg.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(format!("`{key}` must be a string")),
    }
}

/// The vault at the path `wanted`, else the only one of that name; without `wanted` the first.
fn pick<'a>(vaults: &'a [KnownVault], wanted: Option<&str>) -> Result<&'a KnownVault, String> {
    let Some(w) = wanted else {
        return vaults
            .first()
            .ok_or_else(|| "Nixe knows no vault yet: open a folder in a workspace first".into());
    };
    if let Some(vault) = vaults.iter().find(|v| crate::path_to_string(&v.path) == w) {
        return Ok(vault);
    }
    let mut named = vaults.iter().filter(|v| v.name == w);
    match (named.next(), named.next()) {
        (Some(vault), None) => Ok(vault),
        (Some(_), Some(_)) => Err(format!(
            "{w}: several vaults of Nixe have this name, give the path"
        )),
        _ => Err(format!("{w}: not a vault of Nixe")),
    }
}

fn clip(msg: &Value, vaults: &[KnownVault], app_data: &Path) -> Result<Value, String> {
    let url = text(msg, "url")?.ok_or("`url` is missing")?.to_string();
    let title = text(msg, "title")?.filter(|t| !t.trim().is_empty());
    // Decoded like the file of `nixe clip --html`.
    let html = text(msg, "html")?
        .filter(|h| !h.is_empty())
        .map(|h| fetch::decode(h.as_bytes(), None));
    let tags = match msg.get("tags") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(items)) => items
            .iter()
            .map(|t| t.as_str().map(str::to_string))
            .collect::<Option<Vec<_>>>()
            .ok_or("`tags` must be a list of strings")?,
        Some(_) => return Err("`tags` must be a list of strings".into()),
    };
    let vault = pick(vaults, text(msg, "vault")?)?;
    let root = dunce::canonicalize(&vault.path).map_err(|e| format!("{}: {e}", vault.name))?;
    let folder = match text(msg, "folder")? {
        Some(f) => Some(crate::mcp::links_subfolder(f, &links_folder(&root))?),
        None => None,
    };
    let result = links::clip(
        &root,
        app_data,
        ClipRequest {
            url,
            source: html.map_or_else(Source::default, Source::Given),
            title: title.map(str::to_string),
            tags,
            folder,
            ..ClipRequest::default()
        },
        &fetch::fetch_public,
    )?;
    let path = result
        .path
        .strip_prefix(&root)
        .map_err(|_| "the note is outside the vault".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    Ok(json!({"ok": true, "path": path, "created": result.created, "vault": vault.name}))
}

/// The answer to one message (the bytes of a frame).
pub fn handle(body: &[u8], vaults: &[KnownVault], app_data: &Path) -> Value {
    let msg: Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(e) => return failure(format!("not JSON: {e}")),
    };
    match msg.get("type").and_then(Value::as_str) {
        Some("clip") => clip(&msg, vaults, app_data).unwrap_or_else(failure),
        Some("vaults") => vaults_answer(vaults),
        Some(other) => failure(format!("unknown message type \"{other}\"")),
        None => failure("`type` is missing"),
    }
}

/// Answers the frames of `input` on `out` until the browser closes the port. A frame over the
/// limit or cut off is answered once and ends the conversation.
pub fn serve(
    input: &mut dyn Read,
    out: &mut dyn Write,
    vaults: &[KnownVault],
    app_data: &Path,
) -> io::Result<()> {
    loop {
        match read_frame(input) {
            Ok(Some(body)) => write_frame(out, &handle(&body, vaults, app_data))?,
            Ok(None) => return Ok(()),
            Err(FrameError::TooLarge(n)) => {
                return write_frame(
                    out,
                    &failure(format!(
                        "message of {n} bytes is over the limit of {MAX_MESSAGE_BYTES}"
                    )),
                )
            }
            Err(FrameError::Truncated) => {
                return write_frame(out, &failure("the message was cut off"))
            }
            Err(FrameError::Io(e)) => return Err(e),
        }
    }
}

/// `nixe native-host`: the process the browser starts. Extra arguments (the origin, Firefox
/// adds the manifest path) are ignored.
pub fn run(app_data: &Path) -> Result<(), CliError> {
    let vaults = known_vaults(app_data);
    serve(
        &mut io::stdin().lock(),
        &mut io::stdout().lock(),
        &vaults,
        app_data,
    )
    .map_err(|e| CliError::Failed(e.to_string()))
}

// ---- Host manifests -------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Linux,
    Mac,
    Windows,
}

impl Os {
    pub const CURRENT: Os = if cfg!(target_os = "macos") {
        Os::Mac
    } else if cfg!(windows) {
        Os::Windows
    } else {
        Os::Linux
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Browser {
    Chrome,
    Edge,
    Brave,
    Firefox,
}

impl Browser {
    pub const ALL: [Browser; 4] = [
        Browser::Chrome,
        Browser::Edge,
        Browser::Brave,
        Browser::Firefox,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Browser::Chrome => "Chrome",
            Browser::Edge => "Edge",
            Browser::Brave => "Brave",
            Browser::Firefox => "Firefox",
        }
    }

    pub fn is_firefox(self) -> bool {
        self == Browser::Firefox
    }
}

/// The manifest text for `browser`; `host` is the executable the browser starts.
pub fn manifest(browser: Browser, host: &Path) -> Value {
    let mut m = json!({
        "name": HOST_NAME,
        "description": DESCRIPTION,
        "path": crate::path_to_string(host),
        "type": "stdio",
    });
    if browser.is_firefox() {
        m["allowed_extensions"] = json!(ALLOWED_FIREFOX_EXTENSIONS);
    } else {
        let origins: Vec<String> = ALLOWED_CHROMIUM_EXTENSIONS
            .iter()
            .map(|id| format!("chrome-extension://{id}/"))
            .collect();
        m["allowed_origins"] = json!(origins);
    }
    m
}

/// Where a browser looks for the host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub browser: Browser,
    /// The manifest file. On Windows one file for all browsers (in the data directory) and the
    /// registry key points to it.
    pub file: PathBuf,
    /// Directory that exists when the browser is installed (Linux and macOS); the host is not
    /// registered for a browser that is not there.
    pub profile_dir: Option<PathBuf>,
    /// Windows: the registry key below `HKEY_CURRENT_USER`.
    pub registry_key: Option<String>,
}

pub fn targets(os: Os, home: &Path, data: &Path) -> Vec<Target> {
    Browser::ALL
        .iter()
        .map(|&browser| match os {
            Os::Windows => {
                let vendor = match browser {
                    Browser::Chrome => "Google\\Chrome",
                    Browser::Edge => "Microsoft\\Edge",
                    Browser::Brave => "BraveSoftware\\Brave-Browser",
                    Browser::Firefox => "Mozilla",
                };
                let file = if browser.is_firefox() {
                    "native-host-firefox.json"
                } else {
                    "native-host-chromium.json"
                };
                Target {
                    browser,
                    file: data.join(file),
                    profile_dir: None,
                    registry_key: Some(format!(
                        "Software\\{vendor}\\NativeMessagingHosts\\{HOST_NAME}"
                    )),
                }
            }
            Os::Linux | Os::Mac => {
                let (profile, hosts) = match (os, browser) {
                    (Os::Mac, Browser::Chrome) => (
                        "Library/Application Support/Google/Chrome",
                        "NativeMessagingHosts",
                    ),
                    (Os::Mac, Browser::Edge) => (
                        "Library/Application Support/Microsoft Edge",
                        "NativeMessagingHosts",
                    ),
                    (Os::Mac, Browser::Brave) => (
                        "Library/Application Support/BraveSoftware/Brave-Browser",
                        "NativeMessagingHosts",
                    ),
                    (Os::Mac, Browser::Firefox) => (
                        "Library/Application Support/Mozilla",
                        "NativeMessagingHosts",
                    ),
                    (_, Browser::Chrome) => (".config/google-chrome", "NativeMessagingHosts"),
                    (_, Browser::Edge) => (".config/microsoft-edge", "NativeMessagingHosts"),
                    (_, Browser::Brave) => (
                        ".config/BraveSoftware/Brave-Browser",
                        "NativeMessagingHosts",
                    ),
                    (_, Browser::Firefox) => (".mozilla", "native-messaging-hosts"),
                };
                let profile = home.join(profile);
                Target {
                    browser,
                    file: profile.join(hosts).join(format!("{HOST_NAME}.json")),
                    profile_dir: Some(profile),
                    registry_key: None,
                }
            }
        })
        .collect()
}

/// The script the manifests point to: a manifest `path` cannot carry arguments.
pub fn launcher(os: Os, data: &Path) -> PathBuf {
    data.join(match os {
        Os::Windows => "nixe-native-host.cmd",
        _ => "nixe-native-host",
    })
}

pub fn launcher_script(os: Os, exe: &Path) -> String {
    match os {
        Os::Windows => format!(
            "@echo off\r\n\"{}\" native-host %*\r\n",
            exe.to_string_lossy()
        ),
        _ => format!(
            "#!/bin/sh\nexec '{}' native-host \"$@\"\n",
            exe.to_string_lossy().replace('\'', "'\\''")
        ),
    }
}

/// The `reg` arguments that point the browser to the manifest file.
pub fn registry_args(key: &str, file: &Path) -> Vec<String> {
    vec![
        "add".into(),
        format!("HKCU\\{key}"),
        "/ve".into(),
        "/t".into(),
        "REG_SZ".into(),
        "/d".into(),
        file.to_string_lossy().into_owned(),
        "/f".into(),
    ]
}

fn write_file(path: &Path, text: &str) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    if std::fs::read_to_string(path).is_ok_and(|old| old == text) {
        return Ok(());
    }
    std::fs::write(path, text)
}

/// Writes the launcher and the manifests for the browsers that are installed, and returns their
/// labels. Safe to repeat: the files are rewritten with the same content.
/// `register` runs for each registry key (Windows); tests pass a recorder.
pub fn install_with(
    os: Os,
    exe: &Path,
    home: &Path,
    data: &Path,
    register: &mut dyn FnMut(&str, &Path) -> io::Result<()>,
) -> io::Result<Vec<&'static str>> {
    let host = launcher(os, data);
    write_file(&host, &launcher_script(os, exe))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&host, std::fs::Permissions::from_mode(0o755))?;
    }
    let mut done = Vec::new();
    for t in targets(os, home, data) {
        if t.profile_dir.as_ref().is_some_and(|d| !d.is_dir()) {
            continue;
        }
        let text =
            serde_json::to_string_pretty(&manifest(t.browser, &host)).map_err(io::Error::other)?;
        write_file(&t.file, &text)?;
        if let Some(key) = &t.registry_key {
            register(key, &t.file)?;
        }
        done.push(t.browser.label());
    }
    Ok(done)
}

/// [`install_with`] for this machine.
pub fn install(app_data: &Path) -> Result<Vec<&'static str>, String> {
    let exe = std::env::current_exe()
        .and_then(std::fs::canonicalize)
        .map_err(|e| e.to_string())?;
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .ok_or("cannot locate the home directory")?;
    let browsers = install_with(Os::CURRENT, &exe, &home, app_data, &mut |key, file| {
        let status = std::process::Command::new("reg")
            .args(registry_args(key, file))
            .output()?;
        if status.status.success() {
            Ok(())
        } else {
            Err(io::Error::other(
                String::from_utf8_lossy(&status.stderr).trim().to_string(),
            ))
        }
    })
    .map_err(|e| e.to_string())?;
    if browsers.is_empty() {
        Err("No supported browser found (Chrome, Edge, Brave or Firefox).".into())
    } else {
        Ok(browsers)
    }
}

#[cfg(test)]
mod tests;
