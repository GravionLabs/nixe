//! `plugin_add` (#1947): copies the plugin of a folder the user chose into `.nixe/plugins/<id>/` of
//! the open vault. It brings third-party code into the vault, so everything is checked before
//! anything is written, and the copy is off until the user enables it as every other plugin.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, State};

use super::{
    open_vault_key, own_dir, read_bytes, read_confirmed, valid_id, write_json, CHANGE, CODE_FILES,
    CONFIRMED_FILE, MAX_BYTES, MAX_CODE_BYTES, PLUGINS_DIR,
};
use crate::access::Access;
use crate::command_error::{blocking_coded, CommandError};
use crate::AppState;

/// The longest name of a folder.
const MAX_ID_LEN: usize = 255;

/// The checked files of a chosen folder: what is written are these bytes, nothing is read twice.
struct Source {
    id: String,
    files: Vec<(&'static str, Vec<u8>)>,
}

/// The bytes of the regular file `name` of `dir`, no link, up to `max`; `None` when there is none.
fn file(dir: &Path, name: &str, max: u64) -> Result<Option<Vec<u8>>, String> {
    let path = dir.join(name);
    if fs::symlink_metadata(&path).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(format!("{}: is a link", path.display()));
    }
    read_bytes(&path, max)
}

/// The id of the manifest, which needs what the plugin list requires (`PLUGIN_MANIFEST`): `id`,
/// `name` and `version`, the id a valid folder name.
fn manifest_id(bytes: &[u8]) -> Result<String, String> {
    let fail = |what: &str| format!("manifest.json {what}");
    let manifest: serde_json::Value =
        serde_json::from_slice(bytes).map_err(|_| fail("is not valid JSON"))?;
    let text = |key: &str| {
        manifest
            .get(key)
            .and_then(serde_json::Value::as_str)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| fail(&format!("has no valid value for: {key}")))
    };
    let id = text("id")?;
    text("name")?;
    text("version")?;
    if !valid_id(id) || id.len() > MAX_ID_LEN {
        return Err(fail("has no valid value for: id"));
    }
    Ok(id.to_owned())
}

fn read_source(dir: &Path) -> Result<Source, String> {
    let [manifest_file, main_file, styles_file] = CODE_FILES;
    let missing = |name: &str| format!("the folder has no {name}");
    let manifest = file(dir, manifest_file, MAX_BYTES)?.ok_or_else(|| missing(manifest_file))?;
    let id = manifest_id(&manifest)?;
    let main = file(dir, main_file, MAX_CODE_BYTES)?.ok_or_else(|| missing(main_file))?;
    let styles = file(dir, styles_file, MAX_CODE_BYTES)?;
    let mut files = vec![(manifest_file, manifest), (main_file, main)];
    files.extend(styles.map(|bytes| (styles_file, bytes)));
    Ok(Source { id, files })
}

/// Takes the confirmation of `id` for the vault `key` back, so that a copy that is new to the vault
/// is off, whatever `.nixe/local/plugins.json` still names.
pub(super) fn forget(store: &Path, key: &str, id: &str) -> Result<(), String> {
    let mut confirmed = read_confirmed(store)?;
    if confirmed
        .vaults
        .get_mut(key)
        .is_some_and(|here| here.remove(id).is_some())
    {
        write_json(store, CONFIRMED_FILE, &confirmed)?;
    }
    Ok(())
}

fn write_files(dir: &Path, files: &[(&str, Vec<u8>)]) -> Result<(), String> {
    for (name, bytes) in files {
        let path = dir.join(name);
        fs::File::create_new(&path)
            .and_then(|mut f| f.write_all(bytes).and_then(|()| f.sync_all()))
            .map_err(|e| format!("{}: {e}", path.display()))?;
    }
    Ok(())
}

/// Copies the plugin of the folder `chosen` into `vault`, which must be `expected`. `chosen` must
/// be one the user granted; `store` is the app data directory. On a failure the vault has no
/// folder of the plugin. The errors are plain: their text names the reason, which a code for a
/// file error would replace.
pub(crate) fn add_with(
    access: &Access,
    vault: &Path,
    store: &Path,
    expected: &str,
    chosen: &Path,
) -> Result<(), CommandError> {
    let key = open_vault_key(vault, expected).map_err(CommandError::plain)?;
    let real = access.folder(chosen)?;
    // Without a trailing separator, which would follow a link.
    let chosen: PathBuf = chosen.components().collect();
    copy(vault, store, &key, &chosen, &real).map_err(CommandError::plain)
}

/// Checks the folder `chosen` (`real` is its canonical path) and copies its plugin into `vault`.
fn copy(vault: &Path, store: &Path, key: &str, chosen: &Path, real: &Path) -> Result<(), String> {
    match fs::symlink_metadata(chosen) {
        Ok(meta) if meta.is_dir() => {}
        Ok(meta) if meta.file_type().is_symlink() => {
            return Err(format!("the chosen folder is a link: {}", chosen.display()))
        }
        _ => return Err(format!("not a folder: {}", chosen.display())),
    }
    let Source { id, files } = read_source(real)?;

    let _lock = CHANGE.lock().unwrap_or_else(|e| e.into_inner());
    let plugins = own_dir(vault, PLUGINS_DIR, true)?;
    let target = plugins.join(&id);
    match fs::symlink_metadata(&target) {
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Ok(_) => return Err(format!("the vault already has a plugin with the id {id}")),
        Err(e) => return Err(format!("{}: {e}", target.display())),
    }
    // Hidden, so the plugin list skips it.
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let temp = plugins.join(format!(".adding-{}-{nanos}", std::process::id()));
    fs::create_dir(&temp).map_err(|e| format!("{}: {e}", temp.display()))?;
    let added = write_files(&temp, &files)
        .and_then(|()| forget(store, key, &id))
        .and_then(|()| {
            fs::rename(&temp, &target).map_err(|e| format!("{}: {e}", target.display()))
        });
    if added.is_err() {
        if let Err(e) = fs::remove_dir_all(&temp) {
            log::warn!("{}: {e}", temp.display());
        }
    }
    added
}

/// Copies the plugin of `folder`, chosen by the user in a dialog, into the open vault, which must
/// be `vault`.
#[tauri::command]
pub async fn plugin_add(
    app: AppHandle,
    state: State<'_, AppState>,
    vault: String,
    folder: String,
) -> Result<(), CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let store = app.path().app_data_dir().map_err(|e| e.to_string())?;
    blocking_coded(move || {
        let access = app.state::<Access>();
        add_with(&access, &root, &store, &vault, Path::new(&folder))
    })
    .await
}

#[cfg(test)]
mod tests;
