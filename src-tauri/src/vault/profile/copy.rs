//! The own profiles the app makes and removes (#1242): a copy of a built-in profile in
//! `<app data>/profiles/<id>/`, and the removal of such a folder. Both take an id, never a path,
//! and write only below the folder of the own profiles.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use super::{builtin, own_profiles, OWN_FOLDER, PROFILE_FILES};

/// The longest id of a copy: it is a folder name.
const ID_LIMIT: usize = 64;

/// An own profile that was left out, for the list of the app. `id` is the name of its folder;
/// `None`: the folder of the own profiles itself cannot be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OwnFault {
    pub id: Option<String>,
    pub reason: String,
}

/// What the app needs beyond the list of profiles to manage the own ones.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Own {
    /// The folder of the own profiles; `None` without an app data folder.
    pub folder: Option<String>,
    pub faults: Vec<OwnFault>,
}

/// The folder of the own profiles and the faults of those that are left out.
pub fn own(app_data: Option<&Path>) -> Result<Own, String> {
    let base = app_data.map(|d| d.join(OWN_FOLDER));
    let (_, faults) = own_profiles(app_data)?;
    let faults = faults
        .into_iter()
        .map(|f| OwnFault {
            id: f
                .folder
                .file_name()
                .filter(|_| Some(&f.folder) != base.as_ref())
                .map(|n| n.to_string_lossy().into_owned()),
            reason: f.reason,
        })
        .collect();
    Ok(Own {
        folder: base.map(|b| b.to_string_lossy().into_owned()),
        faults,
    })
}

pub(super) fn base_of(app_data: Option<&Path>) -> Result<PathBuf, String> {
    app_data
        .map(|d| d.join(OWN_FOLDER))
        .ok_or_else(|| "there is no app data folder".to_string())
}

/// The id of a new own profile: the pattern of the schema, at most [`ID_LIMIT`] characters, and
/// not the id of a built-in profile.
pub(super) fn check_new_id(id: &str) -> Result<(), String> {
    let valid = id.len() <= ID_LIMIT
        && id.starts_with(|c: char| c.is_ascii_lowercase())
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !valid {
        return Err(format!("invalid name: {id}"));
    }
    if builtin()?.iter().any(|p| p.id == id) {
        return Err(format!("the id {id} is reserved by a built-in profile"));
    }
    Ok(())
}

/// Copies the manifest and the assets of the built-in profile `from` to the own profile `id`, with
/// `name` as its name in every language. A refusal writes nothing: the files are written into a
/// hidden folder, which the list ignores and which becomes `<id>` when all of them are there.
pub fn copy(app_data: Option<&Path>, from: &str, id: &str, name: &str) -> Result<(), String> {
    let base = base_of(app_data)?;
    check_new_id(id)?;
    let name = name.trim();
    if name.is_empty() {
        return Err("invalid name: the profile needs a name".to_string());
    }
    let source = builtin()?
        .iter()
        .find(|p| p.id == from)
        .ok_or_else(|| format!("unknown profile: {from}"))?;
    create(&base, id, |folder| {
        write_copy(&source.id, &source.languages, id, name, folder)
    })
}

/// Makes the own profile `id` in `base` from what `write` puts into the folder it gets. A taken id
/// is refused. The files are written into a hidden folder, which the list ignores and which
/// becomes `<id>` when all of them are there.
pub(super) fn create(
    base: &Path,
    id: &str,
    write: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    check_free(base, id)?;
    let target = base.join(id);
    let partial = base.join(format!(".{id}.partial"));
    // A leftover of a copy that was cut off.
    if fs::symlink_metadata(&partial).is_ok() {
        fs::remove_dir_all(&partial).map_err(|e| format!("{}: {e}", partial.display()))?;
    }
    let written = write(&partial).and_then(|()| {
        fs::rename(&partial, &target).map_err(|e| format!("{}: {e}", target.display()))
    });
    if written.is_err() {
        let _ = fs::remove_dir_all(&partial);
    }
    written
}

/// Refuses an id that has a folder (or anything else) already.
pub(super) fn check_free(base: &Path, id: &str) -> Result<(), String> {
    if fs::symlink_metadata(base.join(id)).is_ok() {
        return Err(format!("already exists: {id}"));
    }
    Ok(())
}

fn write_copy(
    from: &str,
    languages: &[String],
    id: &str,
    name: &str,
    folder: &Path,
) -> Result<(), String> {
    let prefix = format!("{from}/");
    for (path, text) in PROFILE_FILES {
        let Some(relative) = path.strip_prefix(&prefix) else {
            continue;
        };
        let text = if relative == "profile.json" {
            let mut manifest: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
            manifest["id"] = Value::from(id);
            let mut names = serde_json::Map::new();
            for language in languages {
                names.insert(language.clone(), Value::from(name));
            }
            manifest["name"] = Value::Object(names);
            let pretty = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
            format!("{pretty}\n")
        } else {
            (*text).to_string()
        };
        let full = folder.join(relative);
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("{relative}: {e}"))?;
        }
        fs::write(&full, text).map_err(|e| format!("{relative}: {e}"))?;
    }
    Ok(())
}

/// Removes the own profile `id`, a faulty one too: `remove` gets its folder (the app moves it to
/// the trash of the system). `id` is one folder name, so nothing outside the folder of the own
/// profiles is reached; a symlink is handed over itself, not what it points to. No vault is
/// touched.
#[cfg_attr(
    mobile,
    expect(dead_code, reason = "mobile has no command that deletes a profile")
)]
pub fn delete(
    app_data: Option<&Path>,
    id: &str,
    remove: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let base = base_of(app_data)?;
    if id.starts_with('.') || id.contains(['/', '\\', ':']) || id.is_empty() {
        return Err(format!("invalid name: {id}"));
    }
    let folder = base.join(id);
    match fs::symlink_metadata(&folder) {
        Ok(meta) if !meta.is_file() => remove(&folder),
        _ => Err(format!("unknown profile: {id}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use crate::vault::profile::{apply_all, find, list, Source};

    fn remove(folder: &Path) -> Result<(), String> {
        fs::remove_dir_all(folder).map_err(|e| e.to_string())
    }

    fn entries(folder: &Path) -> Vec<String> {
        let Ok(read) = fs::read_dir(folder) else {
            return Vec::new();
        };
        let mut names: Vec<String> = read
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_copy_is_an_own_profile_that_sets_up_the_same_vault() {
        let data = TestDir::new("nixe-profile-copy-");
        copy(Some(&data), "para", "my-para", " My PARA ").unwrap();

        let (profiles, faults) = list(Some(&data)).unwrap();
        assert_eq!(faults, []);
        let mine = profiles.iter().find(|p| p.id == "my-para").unwrap();
        assert_eq!(mine.source, Source::Own);
        assert_eq!(mine.name["en"], "My PARA");
        assert_eq!(mine.name["de"], "My PARA");
        assert_eq!(entries(&data.join("profiles")), ["my-para"]);

        let builtin = TestDir::new("nixe-profile-copy-builtin-");
        let own = TestDir::new("nixe-profile-copy-own-");
        let planned = apply_all(None, &["para".into()], Some("de"), &builtin, false).unwrap();
        let made = apply_all(Some(&data), &["my-para".into()], Some("de"), &own, false).unwrap();
        assert_eq!(made[0].paths, planned[0].paths);
    }

    #[test]
    fn every_built_in_profile_copies_without_a_fault() {
        let data = TestDir::new("nixe-profile-copy-all-");
        for profile in builtin().unwrap() {
            let id = format!("my-{}", profile.id);
            copy(Some(&data), &profile.id, &id, "Mine").unwrap();
            assert!(find(Some(&data), &id).is_ok());
        }
    }

    #[test]
    fn a_reserved_taken_or_invalid_id_writes_nothing() {
        let data = TestDir::new("nixe-profile-copy-refused-");
        let base = data.join("profiles");
        let long = "a".repeat(ID_LIMIT + 1);
        for id in [
            "", "My-Para", "1para", "-x", "a b", "a/b", "..", ".x", "ä", &long, "para", "school",
        ] {
            assert!(copy(Some(&data), "para", id, "Mine").is_err(), "{id}");
        }
        assert!(copy(Some(&data), "para", "mine", "  ").is_err());
        assert!(copy(Some(&data), "nope", "mine", "Mine").is_err());
        assert!(copy(None, "para", "mine", "Mine").is_err());
        assert_eq!(entries(&base), Vec::<String>::new());

        fs::create_dir_all(base.join("taken")).unwrap();
        let err = copy(Some(&data), "para", "taken", "Mine").unwrap_err();
        assert_eq!(err, "already exists: taken");
        assert_eq!(entries(&base.join("taken")), Vec::<String>::new());
        assert_eq!(entries(&base), ["taken"]);
    }

    #[test]
    fn the_faults_name_the_folder_of_the_profile() {
        let data = TestDir::new("nixe-profile-copy-faults-");
        fs::create_dir_all(data.join("profiles/broken")).unwrap();
        let own = own(Some(&data)).unwrap();
        assert_eq!(
            own.folder,
            Some(data.join("profiles").to_string_lossy().into_owned())
        );
        assert_eq!(own.faults.len(), 1);
        assert_eq!(own.faults[0].id.as_deref(), Some("broken"));
        assert_eq!(own.faults[0].reason, "profile.json is missing");

        let unreadable = TestDir::new("nixe-profile-copy-unreadable-");
        fs::write(unreadable.join("profiles"), "a file").unwrap();
        assert_eq!(super::own(Some(&unreadable)).unwrap().faults[0].id, None);
    }

    #[test]
    fn delete_removes_one_own_folder_and_nothing_else() {
        let data = TestDir::new("nixe-profile-delete-");
        let vault = TestDir::new("nixe-profile-delete-vault-");
        copy(Some(&data), "para", "mine", "Mine").unwrap();
        fs::create_dir_all(data.join("profiles/Broken One")).unwrap();
        fs::write(data.join("profiles/note.txt"), "").unwrap();
        apply_all(Some(&data), &["mine".into()], None, &vault, false).unwrap();
        let before = entries(&vault);

        for id in ["", ".", "..", "a/b", "../profiles", "note.txt", "gone"] {
            assert!(delete(Some(&data), id, remove).is_err(), "{id}");
        }
        delete(Some(&data), "mine", remove).unwrap();
        delete(Some(&data), "Broken One", remove).unwrap();
        assert_eq!(entries(&data.join("profiles")), ["note.txt"]);
        assert_eq!(entries(&vault), before);
        assert!(find(None, "para").is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn delete_hands_over_a_symlink_not_its_target() {
        let data = TestDir::new("nixe-profile-delete-link-");
        let elsewhere = TestDir::new("nixe-profile-delete-target-");
        fs::create_dir_all(data.join("profiles")).unwrap();
        std::os::unix::fs::symlink(&*elsewhere, data.join("profiles/linked")).unwrap();
        let mut handed = None;
        delete(Some(&data), "linked", |folder| {
            handed = Some(folder.to_path_buf());
            Ok(())
        })
        .unwrap();
        assert_eq!(handed, Some(data.join("profiles/linked")));
    }
}
