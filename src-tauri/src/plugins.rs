//! The plugins of the vault (#910, docs/plugins.md): the folders of `.nixe/plugins/` and which of
//! them the user enabled on this machine. Nothing here runs a plugin.
//!
//! The enabled ids are in `.nixe/local/plugins.json` of the vault. A vault from Git may bring that
//! file along, so it alone enables nothing: an id counts only when the app data directory of this
//! machine lists it for the vault too.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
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
}

/// One folder of `.nixe/plugins/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginFolder {
    pub id: String,
    /// The text of `manifest.json`; the frontend validates it.
    pub manifest: Option<String>,
    pub fault: Option<PluginFault>,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginList {
    /// The vault that was read; `plugin_set_enabled` wants it back.
    pub vault: String,
    pub plugins: Vec<PluginFolder>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Enabled {
    enabled: BTreeSet<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Confirmed {
    /// Canonical vault path → the ids the user enabled there.
    vaults: BTreeMap<String, BTreeSet<String>>,
}

fn vault_key(vault: &Path) -> Result<String, String> {
    dunce::canonicalize(vault)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("{}: {e}", vault.display()))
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

/// The text of the regular file `path` (no link); `None` when there is none.
fn read_text(path: &Path) -> Result<Option<String>, String> {
    let fail = |e: &dyn std::fmt::Display| format!("{}: {e}", path.display());
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => return Err(fail(&"not a regular file")),
        Ok(_) => {}
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(fail(&e)),
    }
    let mut text = String::new();
    fs::File::open(path)
        .and_then(|f| f.take(MAX_BYTES + 1).read_to_string(&mut text))
        .map_err(|e| fail(&e))?;
    if text.len() as u64 > MAX_BYTES {
        return Err(fail(&"too large"));
    }
    Ok(Some(text))
}

/// Replaces `dir/name` atomically.
fn write_json(dir: &Path, name: &str, value: &impl Serialize) -> Result<(), String> {
    let content = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let target = dir.join(name);
    let tmp = dir.join(format!(".{name}.nixe-tmp"));
    let result = (|| {
        // A left over or planted temp file, maybe a link, is not written through.
        match fs::remove_file(&tmp) {
            Err(e) if e.kind() != ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&tmp, &target)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {e}", target.display())
    })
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

/// The ids that are in the vault's file and confirmed on this machine.
fn enabled_ids(vault: &Path, key: &str, confirmed: &Confirmed) -> BTreeSet<String> {
    let Some(here) = confirmed.vaults.get(key) else {
        return BTreeSet::new();
    };
    enabled_in_vault(vault)
        .intersection(here)
        .cloned()
        .collect()
}

fn read_folder(dir: &Path) -> Result<String, PluginFault> {
    match fs::symlink_metadata(dir) {
        Ok(meta) if meta.is_dir() => {}
        _ => return Err(PluginFault::Link),
    }
    match read_text(&dir.join("manifest.json")) {
        Ok(Some(text)) => Ok(text),
        Ok(None) => Err(PluginFault::Missing),
        Err(_) => Err(PluginFault::Unreadable),
    }
}

/// The plugin folders of `vault`, sorted by id; `store` is the app data directory.
pub fn list_with(vault: &Path, store: &Path) -> Result<PluginList, String> {
    let key = vault_key(vault)?;
    let enabled = match read_confirmed(store) {
        Ok(confirmed) => enabled_ids(vault, &key, &confirmed),
        Err(e) => {
            log::warn!("no plugin counts as enabled: {e}");
            BTreeSet::new()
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
            let (manifest, fault) = match read_folder(&path) {
                Ok(text) => (Some(text), None),
                Err(fault) => (None, Some(fault)),
            };
            plugins.push(PluginFolder {
                enabled: fault.is_none() && enabled.contains(&id),
                id,
                manifest,
                fault,
            });
        }
    }
    plugins.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(PluginList {
        vault: key,
        plugins,
    })
}

/// Enables or disables the plugin `id` of `vault` on this machine. `expected` is the vault of the
/// list the user answered for: another one that opened meanwhile is not changed.
pub fn set_with(
    vault: &Path,
    store: &Path,
    expected: &str,
    id: &str,
    enabled: bool,
) -> Result<(), String> {
    let key = vault_key(vault)?;
    if key != expected {
        return Err("another vault is open".into());
    }
    if !valid_id(id) {
        return Err(format!("invalid plugin id: {id}"));
    }
    let _lock = CHANGE.lock().unwrap_or_else(|e| e.into_inner());
    if !enabled {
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
    }
    let dir = own_dir(vault, PLUGINS_DIR, false)?.join(id);
    read_folder(&dir).map_err(|fault| format!("the plugin {id} cannot be enabled: {fault:?}"))?;
    let mut confirmed = read_confirmed(store)?;
    // Only what was enabled before plus `id`: a foreign entry of either file does not become valid.
    let mut ids = enabled_ids(vault, &key, &confirmed);
    ids.insert(id.to_owned());
    if vault.join(".git").exists() {
        crate::git::gitignore_ensure(vault, LOCAL_DIR)?;
    }
    let local = own_dir(vault, LOCAL_DIR, true)?;
    write_json(
        &local,
        ENABLED_FILE,
        &Enabled {
            enabled: ids.clone(),
        },
    )?;
    confirmed.vaults.insert(key, ids);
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

/// The text of `data.json` of a plugin; `None` when it has none.
pub fn data_load_with(vault: &Path, id: &str) -> Result<Option<String>, String> {
    read_text(&plugin_dir(vault, id)?.join(DATA_FILE))
}

/// Replaces `data.json` of a plugin with `text`, which must be JSON.
pub fn data_save_with(vault: &Path, id: &str, text: &str) -> Result<(), String> {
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

/// Reads `.nixe/plugins/<id>/data.json` of the open vault; `None` when there is none.
#[tauri::command]
pub async fn plugin_data_load(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<String>, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    blocking(move || data_load_with(&root, &id)).await
}

/// Writes `.nixe/plugins/<id>/data.json` of the open vault.
#[tauri::command]
pub async fn plugin_data_save(
    state: State<'_, AppState>,
    id: String,
    text: String,
) -> Result<(), CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    blocking(move || data_save_with(&root, &id, &text)).await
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

/// Enables or disables a plugin of the open vault, which must be `vault`.
#[tauri::command]
pub async fn plugin_set_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    vault: String,
    id: String,
    enabled: bool,
) -> Result<(), CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let store = app.path().app_data_dir().map_err(|e| e.to_string())?;
    blocking(move || set_with(&root, &store, &vault, &id, enabled)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    const MANIFEST: &str = r#"{"id":"demo","name":"Demo","version":"1.0.0"}"#;

    /// A vault with the plugins `demo` and `other`, and the app data directory of one machine.
    fn setup() -> (TestDir, TestDir) {
        let vault = TestDir::new("nixe-plugins-vault-");
        for id in ["demo", "other"] {
            write(
                &vault,
                &format!(".nixe/plugins/{id}/manifest.json"),
                MANIFEST,
            );
        }
        (vault, TestDir::new("nixe-plugins-app-"))
    }

    fn write(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn set(vault: &Path, store: &Path, id: &str, on: bool) -> Result<(), String> {
        set_with(vault, store, &vault_key(vault).unwrap(), id, on)
    }

    fn enabled(vault: &Path, store: &Path) -> Vec<String> {
        let list = list_with(vault, store).unwrap();
        list.plugins
            .into_iter()
            .filter(|p| p.enabled)
            .map(|p| p.id)
            .collect()
    }

    #[test]
    fn data_is_none_without_a_file_and_comes_back_after_saving() {
        let (vault, _) = setup();
        assert_eq!(data_load_with(&vault, "demo").unwrap(), None);
        data_save_with(&vault, "demo", r#"{"color":"red"}"#).unwrap();
        let text = data_load_with(&vault, "demo").unwrap().unwrap();
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value, serde_json::json!({ "color": "red" }));
        assert!(vault.join(".nixe/plugins/demo/data.json").is_file());
        assert_eq!(data_load_with(&vault, "other").unwrap(), None);
    }

    #[test]
    fn data_refuses_bad_ids_bad_json_and_a_missing_folder() {
        let (vault, _) = setup();
        assert!(data_save_with(&vault, "../demo", "{}").is_err());
        assert!(data_load_with(&vault, "").is_err());
        assert!(data_save_with(&vault, "demo", "{nope").is_err());
        // Under the limit compact, over it pretty-printed.
        let compact = format!("[{}0]", "1,".repeat(MAX_BYTES as usize / 4));
        assert!((compact.len() as u64) < MAX_BYTES);
        assert!(data_save_with(&vault, "demo", &compact).is_err());
        assert_eq!(data_load_with(&vault, "demo").unwrap(), None);
        assert!(data_save_with(&vault, "ghost", "{}").is_err());
        assert!(!vault.join(".nixe/plugins/ghost").exists());
        assert_eq!(data_load_with(&vault, "demo").unwrap(), None);
    }

    #[cfg(unix)]
    #[test]
    fn data_does_not_follow_a_linked_plugin_folder() {
        let (vault, _) = setup();
        let outside = TestDir::new("nixe-plugins-outside-");
        fs::remove_dir_all(vault.join(".nixe/plugins/other")).unwrap();
        std::os::unix::fs::symlink(&*outside, vault.join(".nixe/plugins/other")).unwrap();
        assert!(data_save_with(&vault, "other", "{}").is_err());
        assert!(data_load_with(&vault, "other").is_err());
        assert!(!outside.join("data.json").exists());
    }

    #[test]
    fn a_vault_without_plugins_lists_none() {
        let vault = TestDir::new("nixe-plugins-vault-");
        let store = TestDir::new("nixe-plugins-app-");
        assert!(list_with(&vault, &store).unwrap().plugins.is_empty());
        assert!(!vault.join(".nixe").exists());
    }

    #[test]
    fn plugins_are_listed_disabled_with_their_manifest() {
        let (vault, store) = setup();
        let list = list_with(&vault, &store).unwrap();
        let ids: Vec<_> = list.plugins.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["demo", "other"]);
        assert_eq!(list.plugins[0].manifest.as_deref(), Some(MANIFEST));
        assert_eq!(list.plugins[0].fault, None);
        assert!(list.plugins.iter().all(|p| !p.enabled));
    }

    #[test]
    fn enabling_writes_to_nixe_local_and_disabling_takes_it_back() {
        let (vault, store) = setup();
        set(&vault, &store, "demo", true).unwrap();
        assert_eq!(enabled(&vault, &store), ["demo"]);
        let text = fs::read_to_string(vault.join(".nixe/local/plugins.json")).unwrap();
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value, serde_json::json!({ "enabled": ["demo"] }));
        set(&vault, &store, "other", true).unwrap();
        set(&vault, &store, "demo", false).unwrap();
        assert_eq!(enabled(&vault, &store), ["other"]);
    }

    #[test]
    fn a_vault_copied_to_a_second_machine_is_disabled() {
        let (vault, store) = setup();
        set(&vault, &store, "demo", true).unwrap();
        // Same vault with its `.nixe/local/`, another app data directory.
        let second = TestDir::new("nixe-plugins-app-");
        assert!(enabled(&vault, &second).is_empty());
    }

    #[test]
    fn a_committed_state_file_enables_nothing() {
        let (vault, store) = setup();
        let forged = r#"{"enabled":["demo","other"]}"#;
        write(&vault, ".nixe/local/plugins.json", forged);
        assert!(enabled(&vault, &store).is_empty());
        // Enabling one plugin does not let the forged entry of the other through, now or later.
        set(&vault, &store, "demo", true).unwrap();
        assert_eq!(enabled(&vault, &store), ["demo"]);
        write(&vault, ".nixe/local/plugins.json", forged);
        assert_eq!(enabled(&vault, &store), ["demo"]);
        // Nor does disabling, which keeps the other entries of the file.
        set(&vault, &store, "demo", false).unwrap();
        assert!(enabled(&vault, &store).is_empty());
    }

    #[test]
    fn a_vault_without_its_local_state_is_disabled() {
        let (vault, store) = setup();
        set(&vault, &store, "demo", true).unwrap();
        fs::remove_dir_all(vault.join(".nixe/local")).unwrap();
        assert!(enabled(&vault, &store).is_empty());
    }

    #[test]
    fn another_vault_with_the_same_plugin_is_disabled() {
        let (vault, store) = setup();
        let (clone, _) = setup();
        set(&vault, &store, "demo", true).unwrap();
        write(
            &clone,
            ".nixe/local/plugins.json",
            r#"{"enabled":["demo"]}"#,
        );
        assert!(enabled(&clone, &store).is_empty());
        set(&clone, &store, "demo", true).unwrap();
        set(&clone, &store, "demo", false).unwrap();
        assert_eq!(enabled(&vault, &store), ["demo"]);
    }

    #[test]
    fn an_answer_for_another_vault_changes_nothing() {
        let (vault, store) = setup();
        let (asked, _) = setup();
        let key = vault_key(&asked).unwrap();
        assert!(set_with(&vault, &store, &key, "demo", true).is_err());
        assert!(enabled(&vault, &store).is_empty());
        assert!(!vault.join(".nixe/local").exists());
    }

    #[test]
    fn unknown_and_path_like_ids_are_refused() {
        let (vault, store) = setup();
        for id in ["", ".", "..", "../demo", "a/b", "a\\b", "missing"] {
            assert!(set(&vault, &store, id, true).is_err(), "{id}");
        }
        assert!(!vault.join(".nixe/local").exists());
    }

    #[test]
    fn a_folder_without_readable_manifest_has_a_fault_and_cannot_be_enabled() {
        let (vault, store) = setup();
        fs::create_dir_all(vault.join(".nixe/plugins/empty")).unwrap();
        fs::create_dir_all(vault.join(".nixe/plugins/folder/manifest.json")).unwrap();
        write(
            &vault,
            ".nixe/plugins/huge/manifest.json",
            &" ".repeat(MAX_BYTES as usize + 1),
        );
        write(&vault, ".nixe/plugins/.hidden/manifest.json", MANIFEST);
        write(&vault, ".nixe/plugins/file.txt", "x");
        let list = list_with(&vault, &store).unwrap().plugins;
        let faults: Vec<_> = list.iter().map(|p| (p.id.as_str(), p.fault)).collect();
        assert_eq!(
            faults,
            [
                ("demo", None),
                ("empty", Some(PluginFault::Missing)),
                ("folder", Some(PluginFault::Unreadable)),
                ("huge", Some(PluginFault::Unreadable)),
                ("other", None),
            ]
        );
        for id in ["empty", "folder", "huge"] {
            assert!(set(&vault, &store, id, true).is_err(), "{id}");
        }
    }

    #[test]
    fn damaged_state_files_enable_nothing() {
        let (vault, store) = setup();
        set(&vault, &store, "demo", true).unwrap();
        fs::write(store.join(CONFIRMED_FILE), "{ not json").unwrap();
        assert!(enabled(&vault, &store).is_empty());
        // Enabling would drop what the file held for other vaults.
        assert!(set(&vault, &store, "other", true).is_err());
        fs::remove_file(store.join(CONFIRMED_FILE)).unwrap();
        set(&vault, &store, "demo", true).unwrap();
        write(&vault, ".nixe/local/plugins.json", "{ not json");
        assert!(enabled(&vault, &store).is_empty());
        set(&vault, &store, "other", true).unwrap();
        assert_eq!(enabled(&vault, &store), ["other"]);
    }

    #[test]
    fn enabling_in_a_repository_ignores_nixe_local() {
        let (vault, store) = setup();
        let repo = git2::Repository::init(&*vault).unwrap();
        set(&vault, &store, "demo", true).unwrap();
        assert!(repo.is_path_ignored(".nixe/local/plugins.json").unwrap());
        assert!(!repo
            .is_path_ignored(".nixe/plugins/demo/manifest.json")
            .unwrap());
    }

    #[test]
    fn enabling_outside_a_repository_writes_no_gitignore() {
        let (vault, store) = setup();
        set(&vault, &store, "demo", true).unwrap();
        assert!(!vault.join(".gitignore").exists());
    }

    #[cfg(unix)]
    #[test]
    fn links_do_not_lead_out_of_the_vault() {
        use std::os::unix::fs::symlink;
        let (vault, store) = setup();
        let outside = TestDir::new("nixe-plugins-outside-");
        write(&outside, "manifest.json", MANIFEST);
        symlink(&*outside, vault.join(".nixe/plugins/linked")).unwrap();
        let list = list_with(&vault, &store).unwrap().plugins;
        let linked = list.iter().find(|p| p.id == "linked").unwrap();
        assert_eq!(linked.fault, Some(PluginFault::Link));
        assert_eq!(linked.manifest, None);
        assert!(set(&vault, &store, "linked", true).is_err());

        // A linked `.nixe/local/` is not written through.
        symlink(&*outside, vault.join(".nixe/local")).unwrap();
        assert!(set(&vault, &store, "demo", true).is_err());
        assert!(!outside.join(ENABLED_FILE).exists());
        fs::remove_file(vault.join(".nixe/local")).unwrap();

        // Nor is a planted temp file.
        fs::create_dir(vault.join(".nixe/local")).unwrap();
        let target = outside.join("target");
        fs::write(&target, "keep").unwrap();
        symlink(&target, vault.join(".nixe/local/.plugins.json.nixe-tmp")).unwrap();
        set(&vault, &store, "demo", true).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "keep");
        assert_eq!(enabled(&vault, &store), ["demo"]);
    }
}
