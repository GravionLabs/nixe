//! `nixe vault profiles` and `nixe vault setup <profile>` (#1098): the profile engine of
//! `vault::profile` on the command line, so a vault is set up without the app window and
//! `/vault-setup` can call it. Exit codes: 0 done, 1 the folder cannot be read, 2 wrong
//! arguments, 3 a refused setup (unknown profile, another language than the vault's, an invalid
//! configuration); the refusal writes nothing.

use std::io::Write;
use std::path::Path;

use crate::vault::profile::{self, Status};

pub const EXIT_FAILED: i32 = 1;
pub const EXIT_USAGE: i32 = 2;
pub const EXIT_REFUSED: i32 = 3;

/// The usage text of `nixe vault`; `vault-setup` looks for the line `nixe vault setup <profile>`.
pub const USAGE: &str = "\
usage: nixe vault profiles [--json]                                         list the vault profiles
       nixe vault setup <profile> [--language <code>] [--vault <dir>] [--dry-run] [--json]   apply a profile to a vault
       nixe vault --help

setup works on --vault, else the current folder. Without --language it uses the language of the
vault, else en. It adds what the vault lacks and keeps everything else. --dry-run prints the report
and writes nothing. Own profiles lie in profiles/<id>/ of the app data folder; a faulty one is left
out and named on stderr. A profile of a Git repository that was added in the app has the id
<host>/<owner>/<repository>/<id>; --dry-run also prints its rules for agents.
exit codes: 0 done, 1 the folder cannot be used, 2 wrong arguments, 3 setup refused (unknown
profile, another language than the vault's, an invalid configuration); a refusal writes nothing.";

#[derive(Debug, Default)]
struct Args {
    json: bool,
    help: bool,
    dry_run: bool,
    language: Option<String>,
    vault: Option<String>,
    positional: Vec<String>,
}

fn parse(args: &[String]) -> Result<Args, String> {
    let mut a = Args::default();
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        let (flag, inline) = match arg.split_once('=') {
            Some((f, v)) if f.starts_with("--") => (f, Some(v.to_string())),
            _ => (arg.as_str(), None),
        };
        let mut value = || {
            inline
                .clone()
                .or_else(|| it.next().cloned())
                .ok_or_else(|| format!("{flag} needs a value"))
        };
        match flag {
            "--json" => a.json = true,
            "--dry-run" => a.dry_run = true,
            "--help" | "-h" => a.help = true,
            "--language" => a.language = Some(value()?),
            "--vault" => a.vault = Some(value()?),
            _ if flag.starts_with("--") => return Err(format!("unknown option {flag}")),
            _ => a.positional.push(arg.clone()),
        }
    }
    Ok(a)
}

/// Runs `nixe vault <args>` (the arguments after `vault`) in `cwd`; `app_data` holds the own
/// profiles. The answer goes to `out`, errors to `err`. Returns the exit code.
pub fn run(
    args: &[String],
    cwd: &Path,
    app_data: Option<&Path>,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let usage_error = |err: &mut dyn Write, msg: &str| {
        let _ = writeln!(err, "nixe: {msg}\n{USAGE}");
        EXIT_USAGE
    };
    let a = match parse(args) {
        Ok(a) => a,
        Err(msg) => return usage_error(err, &msg),
    };
    if a.help {
        let _ = writeln!(out, "{USAGE}");
        return 0;
    }
    let (sub, rest) = match a.positional.split_first() {
        Some((s, r)) => (s.as_str(), r),
        None => return usage_error(err, "`vault` needs a command: profiles or setup"),
    };
    match sub {
        "profiles"
            if rest.is_empty() && a.language.is_none() && a.vault.is_none() && !a.dry_run =>
        {
            profiles(a.json, app_data, out, err)
        }
        "profiles" => usage_error(err, "`vault profiles` takes only --json"),
        "setup" => match rest {
            [id] => setup(id, &a, cwd, app_data, out, err),
            _ => usage_error(err, "`vault setup` takes one profile"),
        },
        other => usage_error(err, &format!("unknown vault command {other}")),
    }
}

fn write_out(out: &mut dyn Write, text: &str) -> i32 {
    if out.write_all(text.as_bytes()).is_err() {
        EXIT_FAILED
    } else {
        0
    }
}

fn profiles(json: bool, app_data: Option<&Path>, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let (list, faults) = match profile::list(app_data) {
        Ok(l) => l,
        Err(e) => {
            let _ = writeln!(err, "nixe: {e}");
            return EXIT_REFUSED;
        }
    };
    for fault in faults {
        let _ = writeln!(err, "nixe: {fault}");
    }
    for p in list.iter().filter(|p| !p.dropped_skills.is_empty()) {
        let names = p.dropped_skills.join(", ");
        let _ = writeln!(err, "nixe: {}: skills not offered: {names}", p.id);
    }
    let text = if json {
        let mut s = serde_json::to_string_pretty(&list).unwrap_or_default();
        s.push('\n');
        s
    } else {
        list.iter()
            .map(|p| {
                format!(
                    "{}  {}  [{}]\n",
                    p.id,
                    p.name.get("en").map(String::as_str).unwrap_or_default(),
                    p.languages.join(", ")
                )
            })
            .collect()
    };
    write_out(out, &text)
}

fn setup(
    id: &str,
    a: &Args,
    cwd: &Path,
    app_data: Option<&Path>,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let root = match &a.vault {
        Some(v) => cwd.join(v),
        None => cwd.to_path_buf(),
    };
    let root = match dunce::canonicalize(&root) {
        Ok(r) if r.is_dir() => r,
        Ok(_) => {
            let _ = writeln!(err, "nixe: {}: not a directory", root.display());
            return EXIT_FAILED;
        }
        Err(e) => {
            let _ = writeln!(err, "nixe: {}: {e}", root.display());
            return EXIT_FAILED;
        }
    };
    let report = profile::find(app_data, id).and_then(|p| {
        let language = a.language.as_deref();
        if a.dry_run {
            profile::preview(&p, language, &root)
        } else {
            profile::apply(&p, language, &root)
        }
    });
    let report = match report {
        Ok(r) => r,
        Err(e) => {
            let _ = writeln!(err, "nixe: {e}");
            return EXIT_REFUSED;
        }
    };
    let text = if a.json {
        let mut s = serde_json::to_string_pretty(&report).unwrap_or_default();
        s.push('\n');
        s
    } else {
        let mut s = format!(
            "profile {} (language {})\n",
            report.profile, report.language
        );
        if a.dry_run {
            s.push_str("dry run: nothing is written\n");
        }
        for c in &report.paths {
            let word = match c.status {
                Status::Created => "created",
                Status::Kept => "kept",
                Status::Updated => "updated",
            };
            s.push_str(&format!("{word:<8} {}\n", c.path));
        }
        for n in &report.notices {
            s.push_str(&format!("note: {n}\n"));
        }
        if let (true, Some(repository), Some(rules)) =
            (a.dry_run, &report.repository, &report.rules)
        {
            s.push_str(&format!(
                "rules for agents from {repository}:\n\n{}\n",
                rules.trim_end()
            ));
        }
        s
    };
    write_out(out, &text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    fn run_in(cwd: &Path, a: &[&str]) -> (i32, String, String) {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = run(&args(a), cwd, None, &mut out, &mut err);
        (
            code,
            String::from_utf8(out).unwrap(),
            String::from_utf8(err).unwrap(),
        )
    }

    fn files(root: &Path) -> Vec<String> {
        fn walk(dir: &Path, root: &Path, into: &mut Vec<String>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                into.push(p.strip_prefix(root).unwrap().display().to_string());
                if p.is_dir() {
                    walk(&p, root, into);
                }
            }
        }
        let mut v = Vec::new();
        walk(root, root, &mut v);
        v.sort();
        v
    }

    #[test]
    fn help_prints_the_probe_line() {
        let dir = TestDir::new("cli-vault-help");
        let (code, out, _) = run_in(&*dir, &["--help"]);
        assert_eq!(code, 0);
        assert!(out.contains("nixe vault setup <profile>"));
    }

    #[test]
    fn profiles_json_lists_three_with_skills() {
        let dir = TestDir::new("cli-vault-profiles");
        let (code, out, _) = run_in(&*dir, &["profiles", "--json"]);
        assert_eq!(code, 0);
        let list: serde_json::Value = serde_json::from_str(&out).unwrap();
        let list = list.as_array().unwrap();
        assert_eq!(list.len(), 3);
        assert!(list.iter().all(|p| p["skills"].is_array()));
        let (code, text, _) = run_in(&*dir, &["profiles"]);
        assert_eq!(code, 0);
        assert!(text.contains("para"));
    }

    #[test]
    fn setup_creates_the_vault_and_a_second_run_keeps_everything() {
        let dir = TestDir::new("cli-vault-setup");
        let (code, out, err) = run_in(&*dir, &["setup", "para", "--language", "de", "--json"]);
        assert_eq!((code, err.as_str()), (0, ""), "{out}");
        let first: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert!(first["paths"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["status"] == "created"));
        let (code, out, _) = run_in(&*dir, &["setup", "para", "--language", "de", "--json"]);
        assert_eq!(code, 0);
        let second: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert!(
            second["paths"]
                .as_array()
                .unwrap()
                .iter()
                .all(|c| c["status"] == "kept"),
            "{out}"
        );
    }

    #[test]
    fn setup_takes_the_vault_option_and_prints_text() {
        let dir = TestDir::new("cli-vault-option");
        let (code, out, _) = run_in(&*dir, &["setup", "para", "--vault=."]);
        assert_eq!(code, 0);
        assert!(out.contains("created"));
    }

    #[test]
    fn an_unknown_profile_is_refused_and_writes_nothing() {
        let dir = TestDir::new("cli-vault-unknown");
        let (code, _, err) = run_in(&*dir, &["setup", "nope"]);
        assert_eq!(code, EXIT_REFUSED);
        assert!(err.contains("unknown profile"));
        assert!(files(&dir).is_empty());
    }

    #[test]
    fn another_language_is_refused_and_writes_nothing() {
        let dir = TestDir::new("cli-vault-clash");
        assert_eq!(run_in(&*dir, &["setup", "para", "--language", "de"]).0, 0);
        let before = files(&*dir);
        let config = std::fs::read(&*dir.join(".nixe/config.json")).unwrap();
        let (code, _, err) = run_in(&*dir, &["setup", "school", "--language", "en"]);
        assert_eq!(code, EXIT_REFUSED);
        assert!(err.contains("nothing changed"));
        assert_eq!(files(&dir), before);
        assert_eq!(
            std::fs::read(&*dir.join(".nixe/config.json")).unwrap(),
            config
        );
    }

    #[test]
    fn wrong_arguments_exit_2() {
        let dir = TestDir::new("cli-vault-usage");
        for a in [
            &[][..],
            &["setup"],
            &["setup", "a", "b"],
            &["bogus"],
            &["setup", "para", "--wat"],
            &["setup", "para", "--language"],
            &["profiles", "--vault", "x"],
            &["profiles", "--dry-run"],
        ] {
            assert_eq!(run_in(&*dir, a).0, EXIT_USAGE, "{a:?}");
        }
    }

    #[test]
    fn a_missing_folder_fails_with_1() {
        let dir = TestDir::new("cli-vault-missing");
        assert_eq!(
            run_in(&*dir, &["setup", "para", "--vault", "nope"]).0,
            EXIT_FAILED
        );
    }

    fn run_with(cwd: &Path, app_data: &Path, a: &[&str]) -> (i32, String, String) {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = run(&args(a), cwd, Some(app_data), &mut out, &mut err);
        (
            code,
            String::from_utf8(out).unwrap(),
            String::from_utf8(err).unwrap(),
        )
    }

    /// `<app data>/profiles/<folder>/` with a manifest of the id `id` and one role.
    fn own_profile(app_data: &Path, folder: &str, id: &str) {
        let dir = app_data.join("profiles").join(folder);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "schemaVersion": 1,
            "id": id,
            "version": 1,
            "name": { "en": "Mine" },
            "description": { "en": "My vault." },
            "languages": ["en"],
            "roles": { "inbox": { "path": { "en": "In" } } }
        });
        std::fs::write(dir.join("profile.json"), manifest.to_string()).unwrap();
    }

    #[test]
    fn an_own_profile_is_listed_and_applied() {
        let app = TestDir::new("cli-vault-own-app");
        let dir = TestDir::new("cli-vault-own");
        own_profile(&app, "mine", "mine");
        let (code, out, err) = run_with(&dir, &app, &["profiles", "--json"]);
        assert_eq!((code, err.as_str()), (0, ""));
        let list: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(list[0]["source"], "builtin");
        assert_eq!(list[3]["id"], "mine");
        assert_eq!(list[3]["source"], "own");
        let (code, _, err) = run_with(&dir, &app, &["setup", "mine"]);
        assert_eq!((code, err.as_str()), (0, ""));
        assert!(dir.join("In").is_dir());
    }

    #[test]
    fn a_faulty_own_profile_is_named_on_stderr_and_exits_0() {
        let app = TestDir::new("cli-vault-fault-app");
        let dir = TestDir::new("cli-vault-fault");
        own_profile(&app, "para", "para");
        let (code, out, err) = run_with(&dir, &app, &["profiles"]);
        assert_eq!(code, 0);
        assert_eq!(out.lines().count(), 3);
        assert!(err.contains("the id para is reserved"), "{err}");
        assert!(
            err.contains(&app.join("profiles").join("para").display().to_string()),
            "{err}"
        );
    }

    #[test]
    fn a_dry_run_lists_what_it_would_create_and_writes_nothing() {
        let app = TestDir::new("cli-vault-dry-app");
        let dir = TestDir::new("cli-vault-dry");
        own_profile(&app, "mine", "mine");
        for id in ["mine", "para"] {
            let (code, out, err) = run_with(&dir, &app, &["setup", id, "--dry-run"]);
            assert_eq!((code, err.as_str()), (0, ""));
            assert!(out.contains("nothing is written"), "{out}");
            assert!(out.contains("created  .nixe/config.json"), "{out}");
            assert!(files(&dir).is_empty());
        }
    }
}
