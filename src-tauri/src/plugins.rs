//! The plugins of the vault (#910, docs/plugins.md): the folders of `.nixe/plugins/` and which of
//! them the user enabled on this machine. Nothing here runs a plugin; [`code`] serves the code of
//! a confirmed one to the main window (ADR 0023).
//!
//! The enabled ids are in `.nixe/local/plugins.json` of the vault. A vault from Git may bring that
//! file along, so it alone enables nothing: an id counts only when the app data directory of this
//! machine lists it for the vault too, with the SHA-256 of the plugin's files the user confirmed
//! (#1617): a plugin whose files changed since is not enabled.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};

use crate::command_error::{blocking, CommandError};
use crate::AppState;

const PLUGINS_DIR: &str = ".nixe/plugins";
const LOCAL_DIR: &str = ".nixe/local";
/// The enabled ids, in `.nixe/local/`.
const ENABLED_FILE: &str = "plugins.json";
/// What the user confirmed on this machine, in the app data directory.
const CONFIRMED_FILE: &str = "plugins-confirmed.json";
/// The data of a plugin, in its folder.
const DATA_FILE: &str = "data.json";
/// A larger file is not read.
const MAX_BYTES: u64 = 1024 * 1024;
/// The files the confirmation holds for, in this order; only `styles.css` may be missing.
const CODE_FILES: [&str; 3] = ["manifest.json", "main.js", "styles.css"];
/// A larger `main.js` or `styles.css` is not read.
const MAX_CODE_BYTES: u64 = 32 * 1024 * 1024;

/// Held while the two files change.
static CHANGE: Mutex<()> = Mutex::new(());

/// Why the manifest of a plugin folder was not read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PluginFault {
    /// The folder has no `manifest.json`.
    Missing,
    /// The folder is a link: it could lead out of the vault.
    Link,
    /// `manifest.json` is no regular file, too large or no UTF-8 text.
    Unreadable,
    /// `main.js` is missing, or it or `styles.css` is no regular file or too large.
    Code,
}

/// One folder of `.nixe/plugins/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginFolder {
    pub id: String,
    /// The text of `manifest.json`; the frontend validates it.
    pub manifest: Option<String>,
    pub fault: Option<PluginFault>,
    /// The SHA-256 of the plugin's files (`read_folder`); `plugin_set_enabled` wants it back.
    /// `None` with a fault.
    pub sha256: Option<String>,
    /// Enabled on this machine, for the files as they are now.
    pub enabled: bool,
    /// Enabled on this machine, but its files changed since: it is not enabled until the user
    /// confirms again.
    pub changed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginList {
    /// The vault that was read; `plugin_set_enabled`, `plugin_data_load` and `plugin_data_save`
    /// want it back.
    pub vault: String,
    pub plugins: Vec<PluginFolder>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Enabled {
    enabled: BTreeSet<String>,
}

/// Plugin id → the SHA-256 of its files the user confirmed.
type Hashes = BTreeMap<String, String>;

#[derive(Debug, Default, Serialize, Deserialize)]
struct Confirmed {
    /// Canonical vault path → the plugins the user enabled there.
    #[serde(deserialize_with = "vaults_of_any_version")]
    vaults: BTreeMap<String, Hashes>,
}

/// Reads the entries of a vault also in the format before #1617, a list of ids: those have no
/// hash, so they count as changed and the user is asked again.
fn vaults_of_any_version<'de, D: Deserializer<'de>>(
    d: D,
) -> Result<BTreeMap<String, Hashes>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Entry {
        Hashes(Hashes),
        Ids(BTreeSet<String>),
    }
    let vaults = BTreeMap::<String, Entry>::deserialize(d)?;
    Ok(vaults
        .into_iter()
        .map(|(vault, entry)| {
            let hashes = match entry {
                Entry::Hashes(hashes) => hashes,
                Entry::Ids(ids) => ids.into_iter().map(|id| (id, String::new())).collect(),
            };
            (vault, hashes)
        })
        .collect())
}

fn vault_key(vault: &Path) -> Result<String, String> {
    dunce::canonicalize(vault)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("{}: {e}", vault.display()))
}

/// The key of the open vault `vault`, which must be `expected`: the `PluginList.vault` the caller
/// works for. Another vault that opened meanwhile is neither read nor changed.
fn open_vault_key(vault: &Path, expected: &str) -> Result<String, String> {
    let key = vault_key(vault)?;
    if key != expected {
        return Err("another vault is open".into());
    }
    Ok(key)
}

/// Also keeps an id from naming another folder: no dot, no separator.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The folder `rel` of the vault when none of its parts is a link, so that a committed link leads
/// neither a read nor a write out of the vault; with `create` a missing part is created.
fn own_dir(vault: &Path, rel: &str, create: bool) -> Result<PathBuf, String> {
    let mut dir = vault.to_path_buf();
    for part in rel.split('/') {
        dir.push(part);
        match fs::symlink_metadata(&dir) {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return Err(format!("not a folder of the vault: {}", dir.display())),
            Err(e) if create && e.kind() == ErrorKind::NotFound => {
                fs::create_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            }
            Err(e) => return Err(format!("{}: {e}", dir.display())),
        }
    }
    Ok(dir)
}

/// The bytes of the regular file `path` (no link) up to `max`; `None` when there is none.
fn read_bytes(path: &Path, max: u64) -> Result<Option<Vec<u8>>, String> {
    let fail = |e: &dyn std::fmt::Display| format!("{}: {e}", path.display());
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => return Err(fail(&"not a regular file")),
        Ok(_) => {}
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(fail(&e)),
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(max + 1).read_to_end(&mut bytes))
        .map_err(|e| fail(&e))?;
    if bytes.len() as u64 > max {
        return Err(fail(&"too large"));
    }
    Ok(Some(bytes))
}

/// The text of the regular file `path` (no link); `None` when there is none.
fn read_text(path: &Path) -> Result<Option<String>, String> {
    read_bytes(path, MAX_BYTES)?
        .map(|bytes| String::from_utf8(bytes).map_err(|e| format!("{}: {e}", path.display())))
        .transpose()
}

/// Replaces `dir/name` atomically.
fn write_json(dir: &Path, name: &str, value: &impl Serialize) -> Result<(), String> {
    let content = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let target = dir.join(name);
    crate::write::write_atomic(&target, content.as_bytes())
        .map_err(|e| format!("{}: {e}", target.display()))
}

/// The ids in `.nixe/local/plugins.json`; a file that cannot be read enables nothing.
fn enabled_in_vault(vault: &Path) -> BTreeSet<String> {
    own_dir(vault, LOCAL_DIR, false)
        .and_then(|dir| read_text(&dir.join(ENABLED_FILE)))
        .ok()
        .flatten()
        .and_then(|text| serde_json::from_str::<Enabled>(&text).ok())
        .unwrap_or_default()
        .enabled
}

fn read_confirmed(store: &Path) -> Result<Confirmed, String> {
    match read_text(&store.join(CONFIRMED_FILE))? {
        Some(text) => serde_json::from_str(&text).map_err(|e| format!("{CONFIRMED_FILE}: {e}")),
        None => Ok(Confirmed::default()),
    }
}

/// The plugins that are in the vault's file and confirmed on this machine, with the hash each was
/// confirmed for, whether or not the files still have it.
fn confirmed_here(vault: &Path, key: &str, confirmed: &Confirmed) -> Hashes {
    let Some(here) = confirmed.vaults.get(key) else {
        return Hashes::new();
    };
    let listed = enabled_in_vault(vault);
    here.iter()
        .filter(|(id, _)| listed.contains(*id))
        .map(|(id, sha)| (id.clone(), sha.clone()))
        .collect()
}

/// A plugin folder as read: the text of `manifest.json`, the bytes of `main.js` and the SHA-256
/// over the files of `CODE_FILES` (each with its name and length, a missing one marked), all from
/// the same bytes.
struct FolderRead {
    manifest: String,
    main: Vec<u8>,
    sha256: String,
}

fn read_folder(dir: &Path) -> Result<FolderRead, PluginFault> {
    match fs::symlink_metadata(dir) {
        Ok(meta) if meta.is_dir() => {}
        _ => return Err(PluginFault::Link),
    }
    let [manifest_file, main_file, styles_file] = CODE_FILES;
    let manifest = match read_bytes(&dir.join(manifest_file), MAX_BYTES) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return Err(PluginFault::Missing),
        Err(_) => return Err(PluginFault::Unreadable),
    };
    let code =
        |name: &str| read_bytes(&dir.join(name), MAX_CODE_BYTES).map_err(|_| PluginFault::Code);
    let main = code(main_file)?.ok_or(PluginFault::Code)?;
    let styles = code(styles_file)?;
    let mut hasher = Sha256::new();
    for (name, bytes) in [
        (manifest_file, Some(&manifest)),
        (main_file, Some(&main)),
        (styles_file, styles.as_ref()),
    ] {
        hasher.update(name.as_bytes());
        hasher.update([0]);
        match bytes {
            Some(bytes) => {
                hasher.update(bytes.len().to_string().as_bytes());
                hasher.update([0]);
                hasher.update(bytes);
            }
            None => hasher.update(b"-\0"),
        }
    }
    let sha256 = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let manifest = String::from_utf8(manifest).map_err(|_| PluginFault::Unreadable)?;
    Ok(FolderRead {
        manifest,
        main,
        sha256,
    })
}

/// The plugin folders of `vault`, sorted by id; `store` is the app data directory.
pub fn list_with(vault: &Path, store: &Path) -> Result<PluginList, String> {
    let key = vault_key(vault)?;
    let confirmed = match read_confirmed(store) {
        Ok(confirmed) => confirmed_here(vault, &key, &confirmed),
        Err(e) => {
            log::warn!("no plugin counts as enabled: {e}");
            Hashes::new()
        }
    };
    let mut plugins = Vec::new();
    if let Ok(entries) = own_dir(vault, PLUGINS_DIR, false)
        .and_then(|dir| fs::read_dir(&dir).map_err(|e| e.to_string()))
    {
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(id) = entry.file_name().into_string() else {
                continue;
            };
            // `is_dir` follows a link: a linked folder is listed with its fault.
            if id.starts_with('.') || !path.is_dir() {
                continue;
            }
            let folder = match read_folder(&path) {
                Ok(read) => {
                    let confirmed_for = confirmed.get(&id);
                    let enabled = confirmed_for == Some(&read.sha256);
                    PluginFolder {
                        enabled,
                        changed: confirmed_for.is_some() && !enabled,
                        id,
                        manifest: Some(read.manifest),
                        fault: None,
                        sha256: Some(read.sha256),
                    }
                }
                Err(fault) => PluginFolder {
                    id,
                    manifest: None,
                    fault: Some(fault),
                    sha256: None,
                    enabled: false,
                    changed: false,
                },
            };
            plugins.push(folder);
        }
    }
    plugins.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(PluginList {
        vault: key,
        plugins,
    })
}

/// What `set_with` does to a plugin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change<'a> {
    /// Enables it for the files with this SHA-256, the one of the list the user answered for.
    Enable(&'a str),
    Disable,
}

/// Enables or disables the plugin `id` of `vault` on this machine. `expected` is the vault of the
/// list the user answered for: another one that opened meanwhile is not changed, nor a plugin whose
/// files changed meanwhile.
pub fn set_with(
    vault: &Path,
    store: &Path,
    expected: &str,
    id: &str,
    change: Change<'_>,
) -> Result<(), String> {
    let key = open_vault_key(vault, expected)?;
    if !valid_id(id) {
        return Err(format!("invalid plugin id: {id}"));
    }
    let _lock = CHANGE.lock().unwrap_or_else(|e| e.into_inner());
    let Change::Enable(sha256) = change else {
        // The vault's file first: without its entry the plugin is off, whatever happens next.
        let mut ids = enabled_in_vault(vault);
        ids.remove(id);
        let dir = own_dir(vault, LOCAL_DIR, true)?;
        write_json(&dir, ENABLED_FILE, &Enabled { enabled: ids })?;
        let mut confirmed = read_confirmed(store)?;
        if let Some(here) = confirmed.vaults.get_mut(&key) {
            here.remove(id);
            write_json(store, CONFIRMED_FILE, &confirmed)?;
        }
        return Ok(());
    };
    let dir = own_dir(vault, PLUGINS_DIR, false)?.join(id);
    let read = read_folder(&dir)
        .map_err(|fault| format!("the plugin {id} cannot be enabled: {fault:?}"))?;
    if !read.sha256.eq_ignore_ascii_case(sha256) {
        return Err(format!(
            "the files of the plugin {id} changed; open the plugin list again"
        ));
    }
    let mut confirmed = read_confirmed(store)?;
    // Only what was enabled before plus `id`: a foreign entry of either file does not become valid.
    let mut here = confirmed_here(vault, &key, &confirmed);
    here.insert(id.to_owned(), read.sha256);
    if vault.join(".git").exists() {
        crate::git::gitignore_ensure(vault, LOCAL_DIR)?;
    }
    let local = own_dir(vault, LOCAL_DIR, true)?;
    write_json(
        &local,
        ENABLED_FILE,
        &Enabled {
            enabled: here.keys().cloned().collect(),
        },
    )?;
    confirmed.vaults.insert(key, here);
    fs::create_dir_all(store).map_err(|e| format!("{}: {e}", store.display()))?;
    write_json(store, CONFIRMED_FILE, &confirmed)
}

/// The folder of the plugin `id` with no link on the way.
fn plugin_dir(vault: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("not a plugin id: {id}"));
    }
    own_dir(vault, &format!("{PLUGINS_DIR}/{id}"), false)
}

/// The text of `data.json` of a plugin of `vault`, which must be `expected`; `None` when it has
/// none.
pub fn data_load_with(vault: &Path, expected: &str, id: &str) -> Result<Option<String>, String> {
    open_vault_key(vault, expected)?;
    read_text(&plugin_dir(vault, id)?.join(DATA_FILE))
}

/// Replaces `data.json` of a plugin of `vault`, which must be `expected`, with `text`, which must
/// be JSON.
pub fn data_save_with(vault: &Path, expected: &str, id: &str, text: &str) -> Result<(), String> {
    open_vault_key(vault, expected)?;
    if text.len() as u64 > MAX_BYTES {
        return Err("the data of the plugin is too large".to_string());
    }
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("the data is no JSON: {e}"))?;
    // The file is written pretty-printed, so the limit applies to that size.
    let written = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    if written.len() as u64 > MAX_BYTES {
        return Err("the data of the plugin is too large".to_string());
    }
    write_json(&plugin_dir(vault, id)?, DATA_FILE, &value)
}

/// Reads `.nixe/plugins/<id>/data.json` of the open vault, which must be `vault`; `None` when
/// there is none.
#[tauri::command]
pub async fn plugin_data_load(
    state: State<'_, AppState>,
    vault: String,
    id: String,
) -> Result<Option<String>, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    blocking(move || data_load_with(&root, &vault, &id)).await
}

/// Writes `.nixe/plugins/<id>/data.json` of the open vault, which must be `vault`.
#[tauri::command]
pub async fn plugin_data_save(
    state: State<'_, AppState>,
    vault: String,
    id: String,
    text: String,
) -> Result<(), CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    blocking(move || data_save_with(&root, &vault, &id, &text)).await
}

/// The plugins of the open vault.
#[tauri::command]
pub async fn plugins_list(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<PluginList, CommandError> {
    let vault = crate::commands::files::vault_root_of(&state)?;
    let store = app.path().app_data_dir().map_err(|e| e.to_string())?;
    blocking(move || list_with(&vault, &store)).await
}

/// Enables or disables a plugin of the open vault, which must be `vault`. Enabling needs `sha256`,
/// the hash of the plugin in the list the user answered for.
#[tauri::command]
pub async fn plugin_set_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    vault: String,
    id: String,
    enabled: bool,
    sha256: Option<String>,
) -> Result<(), CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let store = app.path().app_data_dir().map_err(|e| e.to_string())?;
    blocking(move || {
        let change = match (enabled, sha256.as_deref()) {
            (false, _) => Change::Disable,
            (true, Some(sha256)) => Change::Enable(sha256),
            (true, None) => return Err("enabling a plugin needs the hash of its files".into()),
        };
        set_with(&root, &store, &vault, &id, change)
    })
    .await
}

#[cfg(desktop)]
pub(crate) mod add;
#[cfg(desktop)]
pub(crate) mod code;
#[cfg(desktop)]
pub(crate) mod remove;

#[cfg(test)]
mod tests;
