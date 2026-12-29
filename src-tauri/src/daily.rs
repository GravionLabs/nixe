//! `nixe daily` (#80): the daily note of today, from the `daily` section of `.nixe/config.json`
//! (folder, date format, template). The date format is Moment.js, as in `src/app/core/templates/template-core.ts`.

use std::io::Write;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};

use crate::cli::CliError;
use crate::cli_write::{appended, open_in_viewer};
use crate::moment::DEFAULT_FORMAT;
pub use crate::moment::{expand_template, format_moment, Locale};
use crate::{fileops, write};

/// The vault-relative path of the note that `config` names for `now`; refuses a path outside the vault.
pub fn daily_path(
    root: &Path,
    config: &fileops::DailyNotesConfig,
    now: &DateTime<FixedOffset>,
) -> Result<String, CliError> {
    let format = config.format.as_deref().unwrap_or(DEFAULT_FORMAT);
    let name = format_moment(now, format, Locale::of_vault(root));
    let rel = match &config.folder {
        Some(folder) => format!("{folder}/{name}"),
        None => name,
    };
    let rel = rel.replace('\\', "/");
    let rel = rel.trim_matches('/');
    if rel.is_empty()
        || rel.contains(':')
        || rel
            .split('/')
            .any(|c| c.is_empty() || c == "." || c == "..")
    {
        return Err(CliError::Failed(format!("{rel}: not a path in the vault")));
    }
    Ok(format!("{rel}.md"))
}

fn failed(e: impl ToString) -> CliError {
    CliError::Failed(e.to_string())
}

/// Creates the daily note of `now` from its template when it does not exist; returns its path.
fn ensure(root: &Path, now: &DateTime<FixedOffset>) -> Result<PathBuf, CliError> {
    ensure_with(root, &fileops::daily_notes_config(root), now)
}

/// Like `ensure`, with the daily notes settings given (the capture window merges the app settings).
pub(crate) fn ensure_with(
    root: &Path,
    config: &fileops::DailyNotesConfig,
    now: &DateTime<FixedOffset>,
) -> Result<PathBuf, CliError> {
    ensure_named(root, config, now, now)
}

/// Creates the note that `config` names for the moment `named` when it does not exist; its template
/// is filled with `filled`. Returns its path.
pub(crate) fn ensure_named(
    root: &Path,
    config: &fileops::DailyNotesConfig,
    named: &DateTime<FixedOffset>,
    filled: &DateTime<FixedOffset>,
) -> Result<PathBuf, CliError> {
    let rel = daily_path(root, config, named)?;
    let target = root.join(&rel);
    if target.is_file() {
        return Ok(target);
    }
    let text = new_text(root, config, &rel, filled)?;
    if let Some(dir) = target.parent() {
        fileops::create_dir(root, dir).map_err(failed)?;
    }
    let write_root = write::write_root(Some(root), None, &target).map_err(failed)?;
    // A note that another program created meanwhile stays.
    write::rewrite_text_file(&write_root, &target, None, &text, |_| write::Again::Keep)
        .map_err(failed)?;
    Ok(target)
}

/// The text a missing note `rel` starts with: the expanded template, else nothing.
pub(crate) fn new_text(
    root: &Path,
    config: &fileops::DailyNotesConfig,
    rel: &str,
    now: &DateTime<FixedOffset>,
) -> Result<String, CliError> {
    let template = match &config.template {
        Some(t) => fileops::read_template(root, t).map_err(CliError::Failed)?,
        None => String::new(),
    };
    let title = Path::new(rel)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let locale = Locale::of_vault(root);
    Ok(expand_template(&template, &title, now, locale))
}

/// `nixe daily [--append text]`: prints the path of today's daily note. With text it is appended
/// (the note is created from its template first); without, the note opens in the viewer.
pub fn run(
    root: &Path,
    append: Option<&str>,
    now: DateTime<FixedOffset>,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    run_with(root, append, now, out, appended)
}

/// `run`, with the step that adds the text to the note given.
fn run_with(
    root: &Path,
    append: Option<&str>,
    now: DateTime<FixedOffset>,
    out: &mut dyn Write,
    compose: impl FnMut(String, &str) -> String,
) -> Result<(), CliError> {
    let target = ensure(root, &now)?;
    append_or_open(root, &target, append, out, compose, open_in_viewer)
}

/// Appends the text to the existing note `target`, or opens the note with `open` when there is
/// none; prints its path.
pub(crate) fn append_or_open(
    root: &Path,
    target: &Path,
    append: Option<&str>,
    out: &mut dyn Write,
    mut compose: impl FnMut(String, &str) -> String,
    open: impl FnOnce(&Path) -> Result<(), CliError>,
) -> Result<(), CliError> {
    if let Some(text) = append {
        if text.is_empty() {
            return Err(CliError::Usage("nothing to append".into()));
        }
        let write_root = write::write_root(Some(root), None, target).map_err(failed)?;
        write::update_text_file(&write_root, target, |old| compose(old, text)).map_err(failed)?;
    }
    writeln!(out, "{}", target.display()).map_err(failed)?;
    if append.is_none() {
        open(target)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use chrono::TimeZone;

    fn at(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> DateTime<FixedOffset> {
        FixedOffset::east_opt(3600)
            .unwrap()
            .with_ymd_and_hms(y, mo, d, h, mi, 5)
            .unwrap()
    }

    #[test]
    fn formats_moment_tokens() {
        let d = at(2026, 3, 2, 14, 7);
        assert_eq!(format_moment(&d, "YYYY-MM-DD", Locale::En), "2026-03-02");
        assert_eq!(
            format_moment(&d, "YYYY/MM/YYYY-MM-DD", Locale::En),
            "2026/03/2026-03-02"
        );
        assert_eq!(
            format_moment(&d, "dddd, MMMM Do YYYY", Locale::En),
            "Monday, March 2nd 2026"
        );
        assert_eq!(
            format_moment(&d, "[Week] W · hh:mm A Z", Locale::En),
            "Week 10 · 02:07 PM +01:00"
        );
        assert_eq!(format_moment(&d, "DDDD YY E", Locale::En), "061 26 1");
    }

    #[test]
    fn formats_the_iso_week_year_across_the_year_boundary() {
        // 2026 has 53 ISO weeks, so 1 January 2027 is still in 2026-W53.
        for (date, format, expected) in [
            (at(2027, 1, 1, 9, 0), "GGGG-[W]WW", "2026-W53"),
            (at(2026, 12, 31, 9, 0), "GGGG-[W]WW", "2026-W53"),
            (at(2027, 1, 1, 9, 0), "GG YYYY", "26 2027"),
            (at(2024, 12, 30, 9, 0), "GGGG GG YYYY", "2025 25 2024"),
        ] {
            assert_eq!(
                format_moment(&date, format, Locale::En),
                expected,
                "{format}"
            );
        }
    }

    #[test]
    fn formats_the_ordinal_tokens() {
        // Monday 2 March 2026: ISO week 10, day 61 of the year.
        let d = at(2026, 3, 2, 14, 7);
        for (format, expected) in [
            ("Wo", "10th"),
            ("Qo", "1st"),
            ("DDDo", "61st"),
            ("do", "1st"),
        ] {
            assert_eq!(format_moment(&d, format, Locale::En), expected, "{format}");
        }
        // Sunday is day 0 of the week.
        assert_eq!(
            format_moment(&at(2026, 3, 1, 14, 7), "do", Locale::En),
            "0th"
        );
    }

    #[test]
    fn formats_the_locale_tokens_in_english_and_german() {
        // Sunday 1 March 2026: the first day of an English week, the last of a German one.
        let d = at(2026, 3, 1, 14, 7);
        for (format, english, german) in [
            ("gggg", "2026", "2026"),
            ("gg", "26", "26"),
            ("ww", "10", "09"),
            ("w", "10", "9"),
            ("wo", "10th", "9."),
            ("e", "0", "6"),
            ("L", "03/01/2026", "01.03.2026"),
            ("LL", "March 1, 2026", "1. März 2026"),
            ("LT", "2:07 PM", "14:07"),
            // Not supported: as they are.
            ("LLL LLLL LTS", "LLL LLLL LTS", "LLL LLLL LTS"),
            ("[w L] dddd", "w L Sunday", "w L Sunday"),
        ] {
            assert_eq!(format_moment(&d, format, Locale::En), english, "{format}");
            assert_eq!(format_moment(&d, format, Locale::De), german, "{format}");
        }
    }

    #[test]
    fn the_locale_week_follows_the_locale_across_the_year_boundary() {
        for (date, english, german) in [
            (at(2026, 12, 26, 9, 0), "2026-W52 6", "2026-W52 5"),
            (at(2026, 12, 27, 9, 0), "2027-W01 0", "2026-W52 6"),
            (at(2026, 12, 31, 9, 0), "2027-W01 4", "2026-W53 3"),
            (at(2027, 1, 1, 9, 0), "2027-W01 5", "2026-W53 4"),
            (at(2027, 1, 3, 9, 0), "2027-W02 0", "2026-W53 6"),
            (at(2027, 1, 4, 9, 0), "2027-W02 1", "2027-W01 0"),
        ] {
            let format = "gggg-[W]ww e";
            assert_eq!(format_moment(&date, format, Locale::En), english, "{date}");
            assert_eq!(format_moment(&date, format, Locale::De), german, "{date}");
        }
    }

    #[test]
    fn the_daily_note_is_named_in_the_language_of_the_vault() {
        let root = tmp("locale");
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        std::fs::write(
            root.join(".nixe/config.json"),
            r#"{"language":"de","daily":{"format":"gggg-[W]ww"}}"#,
        )
        .unwrap();
        let config = fileops::daily_notes_config(&root);
        assert_eq!(
            daily_path(&root, &config, &at(2027, 1, 1, 9, 0)).unwrap(),
            "2026-W53.md"
        );
    }

    #[test]
    fn expands_template_variables() {
        let d = at(2026, 3, 2, 14, 7);
        let t = "# {{title}} {{date}} {{ time }} {{date:dddd}} {{unknown}} {{";
        assert_eq!(
            expand_template(t, "2026-03-02", &d, Locale::En),
            "# 2026-03-02 2026-03-02 14:07 Monday {{unknown}} {{"
        );
    }

    #[test]
    fn builds_the_path_and_refuses_escapes() {
        let d = at(2026, 3, 2, 14, 7);
        let mut config = fileops::DailyNotesConfig::default();
        assert_eq!(
            daily_path(Path::new(""), &config, &d).unwrap(),
            "2026-03-02.md"
        );
        config.folder = Some("Journal".into());
        config.format = Some("YYYY/MM/YYYY-MM-DD".into());
        assert_eq!(
            daily_path(Path::new(""), &config, &d).unwrap(),
            "Journal/2026/03/2026-03-02.md"
        );
        config.folder = Some("../out".into());
        assert!(daily_path(Path::new(""), &config, &d).is_err());
    }

    fn tmp(name: &str) -> TestDir {
        let dir = TestDir::new(&format!("nixe-daily-{name}-"));
        std::fs::create_dir_all(dir.join(".obsidian")).unwrap();
        std::fs::create_dir_all(dir.join(".nixe")).unwrap();
        dir
    }

    #[test]
    fn creates_from_the_template_then_appends() {
        let root = tmp("run");
        std::fs::write(
            root.join(".nixe/config.json"),
            r#"{"daily":{"folder":"Journal","format":"YYYY/MM/YYYY-MM-DD","template":"Templates/Daily"}}"#,
        )
        .unwrap();
        std::fs::create_dir_all(root.join("Templates")).unwrap();
        std::fs::write(root.join("Templates/Daily.md"), "# {{title}}\n").unwrap();
        let now = at(2026, 3, 2, 14, 7);
        let mut out = Vec::new();
        run(&root, Some("- one"), now, &mut out).unwrap();
        run(&root, Some("- two"), now, &mut out).unwrap();
        let note = root.join("Journal/2026/03/2026-03-02.md");
        assert_eq!(
            std::fs::read_to_string(note).unwrap(),
            "# 2026-03-02\n- one\n- two\n"
        );
        let printed = String::from_utf8(out).unwrap();
        assert_eq!(printed.lines().count(), 2);
        assert!(printed.contains("2026-03-02.md"));
    }

    #[test]
    fn append_adds_to_a_version_saved_in_between() {
        let root = tmp("in-between");
        let note = root.join("2026-03-02.md");
        std::fs::write(&note, "start\n").unwrap();
        let mut reads = 0;
        run_with(
            &root,
            Some("mine"),
            at(2026, 3, 2, 14, 7),
            &mut Vec::new(),
            |existing, text| {
                reads += 1;
                if reads == 1 {
                    std::fs::write(&note, "saved\n").unwrap();
                }
                appended(existing, text)
            },
        )
        .unwrap();
        assert_eq!(std::fs::read_to_string(note).unwrap(), "saved\nmine\n");
    }

    #[test]
    fn append_fails_and_writes_nothing_when_the_note_keeps_changing() {
        let root = tmp("keeps-changing");
        let note = root.join("2026-03-02.md");
        std::fs::write(&note, "start\n").unwrap();
        let mut reads = 0;
        let mut out = Vec::new();
        let err = run_with(
            &root,
            Some("mine"),
            at(2026, 3, 2, 14, 7),
            &mut out,
            |existing, text| {
                reads += 1;
                std::fs::write(&note, format!("saved {reads}\n")).unwrap();
                appended(existing, text)
            },
        )
        .unwrap_err();
        assert!(matches!(err, CliError::Failed(m) if m.contains("changed on disk")));
        assert_eq!(std::fs::read_to_string(note).unwrap(), "saved 5\n");
        assert!(out.is_empty());
    }

    #[test]
    fn creates_the_note_in_the_vault_root_without_a_folder() {
        let root = TestDir::new("nixe-daily-root-");
        let note = ensure_with(
            &root,
            &fileops::DailyNotesConfig::default(),
            &at(2026, 3, 2, 14, 7),
        )
        .unwrap();
        assert_eq!(note, root.join("2026-03-02.md"));
        assert!(note.is_file());
    }

    #[test]
    fn a_missing_template_fails_without_creating_the_note() {
        let root = tmp("missing");
        std::fs::write(
            root.join(".nixe/config.json"),
            r#"{"daily":{"template":"Nope"}}"#,
        )
        .unwrap();
        let err = run(&root, Some("x"), at(2026, 3, 2, 1, 1), &mut Vec::new()).unwrap_err();
        assert!(matches!(err, CliError::Failed(m) if m.contains("Nope")));
        assert!(!root.join("2026-03-02.md").exists());
    }
    /// A template that is a link out of the vault, and one in a folder that is, with the text of
    /// the file outside; each with the `daily.template` that names it.
    #[cfg(unix)]
    #[test]
    fn a_template_linked_from_outside_the_vault_is_refused() {
        use std::os::unix::fs::symlink;
        for (link, target, template) in [
            ("Daily.md", "outside/key", "Daily"),
            ("Templates", "outside", "Templates/Daily"),
        ] {
            let base = tmp("linked");
            let root = base.join("vault");
            std::fs::create_dir_all(&root).unwrap();
            std::fs::create_dir_all(base.join("outside")).unwrap();
            for name in ["key", "Daily.md"] {
                std::fs::write(base.join("outside").join(name), "PRIVATE KEY").unwrap();
            }
            symlink(base.join(target), root.join(link)).unwrap();
            let config = fileops::DailyNotesConfig {
                template: Some(template.into()),
                ..Default::default()
            };
            let err = ensure_with(&root, &config, &at(2026, 3, 2, 1, 1)).unwrap_err();
            assert!(
                matches!(&err, CliError::Failed(m) if m.contains(template) && m.contains("outside")),
                "{err:?}"
            );
            assert!(!root.join("2026-03-02.md").exists());
        }
    }

    #[test]
    fn a_template_path_out_of_the_vault_is_refused() {
        let base = tmp("escape");
        let root = base.join("vault");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(base.join("key.md"), "PRIVATE KEY").unwrap();
        let absolute = base.join("key.md").to_string_lossy().into_owned();
        for template in ["../key", absolute.as_str()] {
            let config = fileops::DailyNotesConfig {
                template: Some(template.into()),
                ..Default::default()
            };
            assert!(ensure_with(&root, &config, &at(2026, 3, 2, 1, 1)).is_err());
            assert!(!root.join("2026-03-02.md").exists());
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_template_linked_inside_the_vault_still_works() {
        let root = tmp("linked-inside");
        std::fs::create_dir_all(root.join("Shared")).unwrap();
        std::fs::write(root.join("Shared/Base.md"), "# {{title}}\n").unwrap();
        std::os::unix::fs::symlink("Shared/Base.md", root.join("Daily.md")).unwrap();
        let config = fileops::DailyNotesConfig {
            template: Some("Daily".into()),
            ..Default::default()
        };
        let note = ensure_with(&root, &config, &at(2026, 3, 2, 1, 1)).unwrap();
        assert_eq!(std::fs::read_to_string(note).unwrap(), "# 2026-03-02\n");
    }
}
