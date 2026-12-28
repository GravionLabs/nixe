//! A new vault from profiles (#1088).

use std::path::Path;

use super::{apply_all, write_welcome, Report, SkillsNote};

/// Creates a vault of `profiles` in `folder`: the folder must not exist or be empty, so no
/// existing file is touched. `dry_run` only checks and plans. A refusal while writing removes what
/// this run created (the folder itself when it did not exist before, else its content, which was
/// empty), so no half vault stays.
pub fn create_from_profiles(
    app_data: Option<&Path>,
    folder: &Path,
    profiles: &[String],
    language: Option<&str>,
    dry_run: bool,
    skills_note: SkillsNote,
) -> Result<Vec<Report>, String> {
    let existed = folder.exists();
    if existed {
        if !folder.is_dir() {
            return Err(format!("{} is not a folder", folder.display()));
        }
        let mut entries = std::fs::read_dir(folder).map_err(|e| e.to_string())?;
        if entries.next().is_some() {
            return Err(format!(
                "{} is not empty: choose an empty or a new folder",
                folder.display()
            ));
        }
    }
    if dry_run {
        // Planned against an empty folder; a folder that is not there yet is planned the same.
        let mut reports = apply_all(app_data, profiles, language, folder, true)?;
        write_welcome(app_data, profiles, &mut reports, skills_note, folder, true)?;
        return Ok(reports);
    }
    if !existed {
        std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    }
    let result = apply_all(app_data, profiles, language, folder, false).and_then(|mut reports| {
        write_welcome(app_data, profiles, &mut reports, skills_note, folder, false)?;
        Ok(reports)
    });
    if result.is_err() {
        if existed {
            if let Ok(entries) = std::fs::read_dir(folder) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let _ = if path.is_dir() {
                        std::fs::remove_dir_all(&path)
                    } else {
                        std::fs::remove_file(&path)
                    };
                }
            }
        } else {
            let _ = std::fs::remove_dir_all(folder);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::super::{copy, list};
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn a_vault_is_created_from_a_copied_profile() {
        let data = TestDir::new("nixe-copy-");
        let dir = TestDir::new("nixe-copy-vault-");
        copy(Some(&data), "para", "my-para", "My PARA").unwrap();
        assert!(list(Some(&data))
            .unwrap()
            .0
            .iter()
            .any(|p| p.id == "my-para"));

        let folder = dir.join("New");
        create_from_profiles(
            Some(&data),
            &folder,
            &["my-para".into()],
            None,
            false,
            SkillsNote::Installing,
        )
        .unwrap();
        assert!(folder.join("Projects").is_dir());
        assert!(folder.join("Welcome.md").is_file());
    }

    #[test]
    fn create_from_profiles_refuses_a_folder_that_is_not_empty() {
        let dir = TestDir::new("nixe-create-full-");
        std::fs::write(dir.join("note.md"), "x").unwrap();
        let err = create_from_profiles(
            None,
            &dir,
            &["para".into()],
            None,
            false,
            SkillsNote::Installing,
        )
        .unwrap_err();
        assert!(err.contains("not empty"));
        assert!(create_from_profiles(
            None,
            &dir,
            &["para".into()],
            None,
            true,
            SkillsNote::Installing
        )
        .is_err());
        assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 1);
    }

    #[test]
    fn create_from_profiles_makes_a_new_folder_and_equals_apply() {
        let dir = TestDir::new("nixe-create-new-");
        let target = dir.join("made/vault");
        let ids = vec!["school".to_string()];
        let planned = create_from_profiles(
            None,
            &target,
            &ids,
            Some("de"),
            true,
            SkillsNote::Installing,
        )
        .unwrap();
        assert!(!target.exists());
        let real = create_from_profiles(
            None,
            &target,
            &ids,
            Some("de"),
            false,
            SkillsNote::Installing,
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(&planned).unwrap(),
            serde_json::to_value(&real).unwrap()
        );
        let other = TestDir::new("nixe-create-ref-");
        let reference = apply_all(None, &ids, Some("de"), &other, false).unwrap();
        // The same, plus the welcome note that only a new vault gets.
        let mut with_welcome = real.clone();
        let paths = &mut with_welcome[0].paths;
        assert_eq!(paths.pop().unwrap().path, "Willkommen.md");
        assert_eq!(
            serde_json::to_value(&reference).unwrap(),
            serde_json::to_value(&with_welcome).unwrap()
        );
        assert!(target.join("Willkommen.md").is_file());
        assert!(!other.join("Willkommen.md").exists());
    }

    #[test]
    fn create_from_profiles_removes_what_a_failed_run_created() {
        let dir = TestDir::new("nixe-create-fail-");
        // An unknown second id fails after the first profile wrote: the new folder goes.
        let target = dir.join("new");
        let err = create_from_profiles(
            None,
            &target,
            &["para".into(), "nope".into()],
            None,
            false,
            SkillsNote::Installing,
        );
        assert!(err.is_err());
        assert!(!target.exists());
        let empty = dir.join("empty");
        std::fs::create_dir(&empty).unwrap();
        assert!(create_from_profiles(
            None,
            &empty,
            &["nope".into()],
            None,
            false,
            SkillsNote::Installing
        )
        .is_err());
        assert!(empty.is_dir());
        assert_eq!(std::fs::read_dir(&empty).unwrap().count(), 0);
    }
}
