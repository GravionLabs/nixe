//! The skills CLI (`npx skills`) on a vault that someone else may have made. In the vault npx would
//! run a program of its `node_modules/.bin` and read its `.npmrc`, so npx starts in a folder of the
//! app instead; `run-skills.cjs` then runs the package npx installed on the vault.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use super::{find_program, Shell};
use crate::write::write_atomic;

pub const NPX_HINT: &str = "npx is not installed. Install Node.js from https://nodejs.org (it includes npx) and make sure `npx` is on your PATH.";

/// The id prefix of the install of the skills of a new vault: `skills-add:a,b` runs
/// `skills add GravionLabs/nixe --skill a b -y` (#1100).
pub const SKILLS_ADD_PREFIX: &str = "skills-add:";

/// The folder of the app data directory that npx starts in.
const FOLDER: &str = "skills-cli";
const RUNNER: &str = "run-skills.cjs";
const RUNNER_TEXT: &str = include_str!("run-skills.cjs");
/// Makes the folder a project of its own, so npm does not look for one in the folders above.
const PACKAGE_TEXT: &str = "{ \"private\": true }\n";
const VAULT_VAR: &str = "NIXE_SKILLS_VAULT";

/// npx with the skills CLI and its arguments `args`. `--package` keeps npx from taking a program
/// `skills` it finds in a `node_modules/.bin`.
pub(super) fn shell(args: &[&str], path: Option<&OsStr>) -> Result<Shell, String> {
    let found = find_program("npx", path).ok_or_else(|| NPX_HINT.to_string())?;
    Ok(Shell {
        program: found.to_string_lossy().into_owned(),
        args: ["--package=skills", "--", "node", RUNNER]
            .iter()
            .chain(args)
            .map(|a| a.to_string())
            .collect(),
        path: path.map(|p| p.to_owned()),
        env: Vec::new(),
    })
}

pub(super) fn skills_add_shell(list: &str, path: Option<&OsStr>) -> Result<Shell, String> {
    let skills: Vec<&str> = list.split(',').collect();
    let valid = |s: &str| {
        s.starts_with(|c: char| c.is_ascii_lowercase())
            && s.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    if skills.is_empty() || !skills.iter().all(|s| valid(s)) {
        return Err(format!("not a list of skill names: “{list}”"));
    }
    let mut args = vec!["add", "GravionLabs/nixe", "--skill"];
    args.extend(skills);
    args.push("-y");
    shell(&args, path)
}

/// `shell` and the folder it starts in: the vault, but for npx the prepared folder in the data
/// directory of the app, with the vault in the environment.
pub(super) fn placed(
    shell: &Shell,
    vault: &Path,
    data_dir: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<(Shell, PathBuf), String> {
    let mut shell = shell.clone();
    if Path::new(&shell.program).file_stem() != Some(OsStr::new("npx")) {
        return Ok((shell, vault.to_path_buf()));
    }
    let folder = prepare(&data_dir()?, vault)?;
    shell.env.push((VAULT_VAR, vault.into()));
    // Windows looks for a program in the working directory first, which is the vault for the CLI.
    shell
        .env
        .push(("NoDefaultCurrentDirectoryInExePath", "1".into()));
    Ok((shell, folder))
}

/// The folder npx starts in, with the runner of this version of the app.
fn prepare(data_dir: &Path, vault: &Path) -> Result<PathBuf, String> {
    let failed = |e: std::io::Error| format!("{}: {e}", data_dir.display());
    std::fs::create_dir_all(data_dir).map_err(failed)?;
    let data = dunce::canonicalize(data_dir).map_err(failed)?;
    let vault = dunce::canonicalize(vault).map_err(|e| format!("{}: {e}", vault.display()))?;
    // npm also looks in the folders above the one it starts in.
    if data.starts_with(&vault) {
        return Err(format!(
            "The vault holds the data folder of Nixe ({}), so files of the vault could decide what npx runs. Nixe does not start it for this vault.",
            data.display()
        ));
    }
    let folder = data.join(FOLDER);
    std::fs::create_dir_all(&folder).map_err(failed)?;
    write_atomic(&folder.join("package.json"), PACKAGE_TEXT.as_bytes()).map_err(failed)?;
    write_atomic(&folder.join(RUNNER), RUNNER_TEXT.as_bytes()).map_err(failed)?;
    Ok(folder)
}

#[cfg(all(test, unix))]
mod tests;
