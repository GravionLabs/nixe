//! The manifest of an own profile in the editor of the app (#1243): reading, checking and writing
//! `<app data>/profiles/<id>/profile.json`. The checks are those of loading a profile, so a saved
//! manifest is one the list shows. Nothing else of the folder is written.

use std::fs;
use std::path::{Path, PathBuf};

use super::super::config::{ConfigText, Fault};
use super::{builtin, fault_at, own_file, parse, validator, OWN_FILE_LIMIT, OWN_FOLDER};

const MANIFEST: &str = "profile.json";

/// The folder of the own profile `id`: one plain name, a folder and no symlink.
fn folder_of(app_data: Option<&Path>, id: &str) -> Result<PathBuf, String> {
    let base = app_data
        .map(|d| d.join(OWN_FOLDER))
        .ok_or("there is no app data folder")?;
    if id.starts_with('.') || id.contains(['/', '\\', ':']) || id.is_empty() {
        return Err(format!("invalid name: {id}"));
    }
    let folder = base.join(id);
    match fs::symlink_metadata(&folder) {
        Ok(meta) if meta.is_dir() => Ok(folder),
        _ => Err(format!("unknown profile: {id}")),
    }
}

/// The manifest as it is on disk; `None` when there is none.
fn on_disk(folder: &Path) -> Result<Option<String>, String> {
    match fs::symlink_metadata(folder.join(MANIFEST)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => own_file(folder, MANIFEST).map(Some),
    }
}

/// The text the editor opens with; empty with `exists: false` for a folder without a manifest.
pub fn read(app_data: Option<&Path>, id: &str) -> Result<ConfigText, String> {
    let text = on_disk(&folder_of(app_data, id)?)?;
    Ok(ConfigText {
        exists: text.is_some(),
        text: text.unwrap_or_default(),
    })
}

/// The faults of `text` as the manifest in `folder`.
fn faults_in(folder: &Path, id: &str, text: &str) -> Result<Vec<Fault>, String> {
    if text.len() as u64 > OWN_FILE_LIMIT {
        return Ok(vec![fault_at("$", "profile.json is larger than 1 MiB")]);
    }
    let reserved: Vec<&str> = builtin()?.iter().map(|p| p.id.as_str()).collect();
    let profile = match parse(id, text, &validator()?, &reserved) {
        Ok(profile) => profile,
        Err(faults) => return Ok(faults),
    };
    let mut faults = Vec::new();
    for (path, asset) in profile.asset_uses() {
        let missing = profile
            .languages
            .iter()
            .find_map(|l| own_file(folder, &format!("assets/{l}/{asset}")).err());
        faults.extend(missing.map(|reason| fault_at(path, reason)));
    }
    Ok(faults)
}

/// The faults `text` would have as the manifest of the own profile `id`; writes nothing.
pub fn validate(app_data: Option<&Path>, id: &str, text: &str) -> Result<Vec<Fault>, String> {
    faults_in(&folder_of(app_data, id)?, id, text)
}

/// Writes `text` as typed as the manifest of the own profile `id`. `expected` is the file the
/// editor started from (`None`: there was none); a file that differs now is refused with
/// `changed-on-disk`, a manifest with a fault with the first one.
pub fn write(
    app_data: Option<&Path>,
    id: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<(), String> {
    let folder = folder_of(app_data, id)?;
    if on_disk(&folder)?.as_deref() != expected {
        return Err("changed-on-disk".into());
    }
    if let Some(first) = faults_in(&folder, id, text)?.first() {
        return Err(format!("{}: {}", first.path, first.message));
    }
    let target = folder.join(MANIFEST);
    match expected {
        Some(expected) => crate::write::replace_text_file(&folder, &target, expected, text),
        None => crate::write::write_text_file(&folder, &target, text),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use crate::vault::profile::{apply_all, copy};

    fn mine() -> (TestDir, String) {
        let data = TestDir::new("nixe-profile-edit-");
        copy(Some(&data), "para", "mine", "Mine").unwrap();
        let text = read(Some(&data), "mine").unwrap().text;
        (data, text)
    }

    fn paths(data: &Path, text: &str) -> Vec<String> {
        validate(Some(data), "mine", text)
            .unwrap()
            .into_iter()
            .map(|f| f.path)
            .collect()
    }

    #[test]
    fn a_saved_manifest_is_what_the_next_apply_uses() {
        let (data, text) = mine();
        assert_eq!(paths(&data, &text), Vec::<String>::new());
        let changed = text.replace("\"Inbox\"", "\"In\"");
        write(Some(&data), "mine", &changed, Some(&text)).unwrap();
        assert_eq!(read(Some(&data), "mine").unwrap().text, changed);

        let vault = TestDir::new("nixe-profile-edit-vault-");
        let reports = apply_all(Some(&data), &["mine".into()], Some("en"), &vault, true).unwrap();
        assert!(reports[0].status("In/").is_some());
        assert!(reports[0].status("Inbox/").is_none());
    }

    #[test]
    fn a_fault_names_its_place_and_nothing_is_written() {
        let (data, text) = mine();
        for (from, to, path) in [
            ("\"version\": 1", "\"version\": 0", "version"),
            ("\"version\": 1", "\"version\": 1, \"extra\": 1", "extra"),
            ("\"id\": \"mine\"", "\"id\": \"other\"", "id"),
            ("\"id\": \"mine\"", "\"id\": \"para\"", "id"),
            ("\"inbox\"", "\"own-role\"", "roles.own-role"),
            ("Welcome.md\",", "Gone.md\",", "welcome.asset"),
            (
                "templates/Meeting.md",
                "templates/Gone.md",
                "templates.1.asset",
            ),
        ] {
            let changed = text.replacen(from, to, 1);
            assert_ne!(changed, text, "{from}");
            assert_eq!(paths(&data, &changed), [path], "{to}");
            let err = write(Some(&data), "mine", &changed, Some(&text)).unwrap_err();
            assert!(err.starts_with(&format!("{path}: ")), "{err}");
        }
        assert_eq!(paths(&data, "{"), ["$"]);
        assert_eq!(read(Some(&data), "mine").unwrap().text, text);
    }

    #[test]
    fn a_file_that_changed_on_disk_is_not_overwritten() {
        let (data, text) = mine();
        let manifest = data.join("profiles/mine/profile.json");
        let theirs = format!("{text}\n");
        fs::write(&manifest, &theirs).unwrap();
        for expected in [Some(text.as_str()), None] {
            let err = write(Some(&data), "mine", &text, expected).unwrap_err();
            assert_eq!(err, "changed-on-disk");
        }
        assert_eq!(fs::read_to_string(&manifest).unwrap(), theirs);

        // A deleted manifest is written again once that is known.
        fs::remove_file(&manifest).unwrap();
        assert!(!read(Some(&data), "mine").unwrap().exists);
        write(Some(&data), "mine", &text, None).unwrap();
        assert_eq!(fs::read_to_string(&manifest).unwrap(), text);
    }

    #[test]
    fn only_the_folder_of_an_own_profile_is_reached() {
        let (data, text) = mine();
        for id in ["", "..", ".x", "a/b", "../profiles", "para", "gone"] {
            assert!(read(Some(&data), id).is_err(), "{id}");
            assert!(write(Some(&data), id, &text, None).is_err(), "{id}");
        }
        assert!(read(None, "mine").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_manifest_is_neither_read_nor_written() {
        let (data, text) = mine();
        let manifest = data.join("profiles/mine/profile.json");
        let elsewhere = data.join("elsewhere.json");
        fs::rename(&manifest, &elsewhere).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &manifest).unwrap();
        assert!(read(Some(&data), "mine").is_err());
        assert!(write(Some(&data), "mine", "{}", Some(&text)).is_err());
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), text);
    }
}
