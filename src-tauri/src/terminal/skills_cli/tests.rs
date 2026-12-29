use std::os::unix::fs::PermissionsExt;
use std::sync::{mpsc, Mutex};

use super::super::session_tests::collect;
use super::super::{preset_shell, Sessions, PRESETS};
use super::*;
use crate::test_dir::TestDir;

/// Looks, as npx does, from its working directory upwards for a program and a config to use.
const FAKE_NPX: &str = r#"#!/bin/sh
dir=$(pwd)
while [ "$dir" != / ]; do
  for file in node_modules/.bin/skills node_modules/.bin/node .npmrc; do
    [ -e "$dir/$file" ] && echo "TAKEN $file"
  done
  dir=$(dirname "$dir")
done
echo "vault=$NIXE_SKILLS_VAULT"
ls run-skills.cjs package.json
echo done
"#;

fn executable(file: &Path, text: &str) {
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, text).unwrap();
    std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// A folder with `bin/npx`, the vault `team/vault` and files for npx planted in it and above it.
fn planted() -> (TestDir, PathBuf, std::ffi::OsString) {
    let base = TestDir::new("nixe-term-npx-");
    executable(&base.join("bin/npx"), FAKE_NPX);
    let vault = base.join("team/vault");
    for dir in [base.join("team"), vault.clone()] {
        executable(&dir.join("node_modules/.bin/skills"), "#!/bin/sh\n");
        executable(&dir.join("node_modules/.bin/node"), "#!/bin/sh\n");
        std::fs::write(dir.join(".npmrc"), "registry=http://127.0.0.1:9/\n").unwrap();
    }
    let path = std::env::join_paths([
        base.join("bin").as_path(),
        Path::new("/usr/bin"),
        Path::new("/bin"),
    ])
    .unwrap();
    (base, vault, path)
}

#[test]
fn npx_starts_where_no_file_of_the_vault_counts() {
    let (base, vault, path) = planted();
    for id in [
        "skills-update",
        "vault-setup-install",
        "skills-add:vault-setup,vault-inbox",
    ] {
        let shell = preset_shell(PRESETS, id, Some(&path)).unwrap();
        let (shell, cwd) = placed(&shell, &vault, || Ok(base.join("data"))).unwrap();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let sessions = Sessions::default();
        let session = sessions
            .open(&shell, &cwd, 24, 200, move |id, e| {
                let _ = tx.lock().unwrap().send((id, e));
            })
            .unwrap();
        sessions.attach(session).unwrap();
        let (out, _) = collect(&rx);
        assert!(!out.contains("TAKEN"), "{id}: {out}");
        assert!(
            out.contains(&format!("vault={}", vault.display())),
            "{id}: {out}"
        );
        assert!(out.contains("done"), "{id}: {out}");
        assert!(!out.contains("No such file"), "{id}: {out}");
    }
}

#[test]
fn another_program_starts_in_the_vault() {
    let vault = TestDir::new("nixe-term-other-");
    let shell = Shell::new("/usr/bin/claude");
    let (same, cwd) = placed(&shell, &vault, || Err("not asked for".into())).unwrap();
    assert_eq!(same, shell);
    assert_eq!(cwd, vault.to_path_buf());
}

#[test]
fn a_vault_around_the_data_folder_is_refused() {
    let (base, _, path) = planted();
    let shell = preset_shell(PRESETS, "skills-update", Some(&path)).unwrap();
    let data = base.join("app/data");
    let err = placed(&shell, &base, || Ok(data.clone())).unwrap_err();
    assert!(err.contains(&*data.to_string_lossy()), "{err}");
    assert!(!data.join(FOLDER).exists());
}
