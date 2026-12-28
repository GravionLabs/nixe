//! The subcommands `weekly` and `monthly` against a vault in a temp directory (#2110).

use std::path::Path;

use nixe_lib::cli::{execute, is_subcommand, CliError};

use super::cli::data_dir;
use crate::test_dir::TestDir;

/// A scratch directory with a vault in `vault/`. The formats hold no date, so the names do not
/// depend on the day of the run.
fn periodic_vault(name: &str) -> TestDir {
    let base = data_dir(name);
    for (path, text) in [
        (
            ".nixe/config.json",
            r#"{"weekly":{"folder":"Weeks","format":"[this week]","template":"T/Note"},"monthly":{"folder":"Months","format":"[this month]","template":"T/Note"}}"#,
        ),
        ("T/Note.md", "# {{title}}\n"),
    ] {
        let file = base.join("vault").join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    base
}

fn run(base: &Path, args: &[&str]) -> Result<String, CliError> {
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    assert!(is_subcommand(&args));
    let mut out = Vec::new();
    execute(&args, &base.join("vault"), &base.join("data"), &mut out)?;
    Ok(String::from_utf8(out).unwrap())
}

#[test]
fn weekly_and_monthly_append_to_their_own_note_and_print_its_path() {
    let base = periodic_vault("periodic");
    for (command, path, title) in [
        ("weekly", "Weeks/this week.md", "this week"),
        ("monthly", "Months/this month.md", "this month"),
    ] {
        let printed = run(&base, &[command, "--append", "- one"]).unwrap();
        run(&base, &[command, "--append=- two"]).unwrap();
        let note = base.join("vault").join(path);
        assert_eq!(Path::new(printed.trim_end()), note, "{command}");
        assert_eq!(
            std::fs::read_to_string(note).unwrap(),
            format!("# {title}\n- one\n- two\n")
        );
    }
}

#[test]
fn weekly_and_monthly_take_no_arguments_and_one_vault() {
    let base = periodic_vault("periodic-usage");
    for command in ["weekly", "monthly"] {
        for args in [
            &[command, "text"][..],
            &[command, "--vault", ".", "--vault", "T"][..],
        ] {
            let err = run(&base, args).unwrap_err();
            assert!(matches!(err, CliError::Usage(_)), "{args:?}: {err:?}");
        }
    }
    assert!(!base.join("vault/Weeks").exists() && !base.join("vault/Months").exists());
}
