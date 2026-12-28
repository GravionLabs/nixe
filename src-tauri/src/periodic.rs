//! `nixe weekly` and `nixe monthly` (#2110): the note of the current week or month, from the
//! sections `weekly` and `monthly` of `.nixe/config.json`. It is created, filled and appended to as
//! the daily note is; its name and `{{date}}` come from the first day of the period.

use std::io::Write;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset, NaiveTime};

use crate::cli::CliError;
use crate::cli_write::{appended, open_in_viewer};
use crate::daily;
use crate::fileops;
use crate::moment::{Locale, Period};

/// Creates the note of the period of `now` from its template when it does not exist; returns its
/// path.
fn ensure(root: &Path, period: Period, now: &DateTime<FixedOffset>) -> Result<PathBuf, CliError> {
    let config = fileops::periodic_notes_config(root, period);
    let format = config.format.as_deref().unwrap_or_default();
    let first = period.first_day(now.date_naive(), format, Locale::of_vault(root));
    // The name depends on the day alone, so a token of the time or the offset does not split a period.
    let named = first.and_time(NaiveTime::MIN).and_utc().fixed_offset();
    let filled = first
        .and_time(now.time())
        .and_local_timezone(*now.offset())
        .single()
        .unwrap_or(*now);
    daily::ensure_named(root, &config, &named, &filled)
}

/// `nixe weekly|monthly [--append text]`: prints the path of the note of the period of `now`. With
/// text it is appended (the note is created from its template first); without, the note opens in
/// the viewer.
pub fn run(
    root: &Path,
    period: Period,
    append: Option<&str>,
    now: DateTime<FixedOffset>,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    run_with(root, period, append, now, out, open_in_viewer)
}

/// `run`, with the step that opens the note given.
fn run_with(
    root: &Path,
    period: Period,
    append: Option<&str>,
    now: DateTime<FixedOffset>,
    out: &mut dyn Write,
    open: impl FnOnce(&Path) -> Result<(), CliError>,
) -> Result<(), CliError> {
    // Before the note is created: a wrong call leaves no note.
    if append == Some("") {
        return Err(CliError::Usage("nothing to append".into()));
    }
    let kind = match period {
        Period::Week => "weekly note",
        Period::Month => "monthly note",
    };
    ensure(root, period, &now)
        .and_then(|note| daily::append_or_open(root, &note, append, out, appended, open))
        .map_err(|e| match e {
            CliError::Failed(message) => CliError::Failed(format!("{kind}: {message}")),
            usage => usage,
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn at(text: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(text).unwrap()
    }

    fn vault(config: &str) -> TestDir {
        let root = TestDir::new("nixe-periodic-");
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        std::fs::write(root.join(".nixe/config.json"), config).unwrap();
        root
    }

    /// The path below the vault of the note that is there after the command ran at `now`.
    fn note(root: &Path, period: Period, now: &str) -> String {
        let path = ensure(root, period, &at(now)).unwrap();
        assert!(path.is_file());
        let rel = path.strip_prefix(root).unwrap();
        rel.to_string_lossy().replace('\\', "/")
    }

    fn append(root: &Path, period: Period, text: &str, now: &str) -> Result<(), CliError> {
        let no_open = |_: &Path| -> Result<(), CliError> { panic!("--append opened the note") };
        run_with(root, period, Some(text), at(now), &mut Vec::new(), no_open)
    }

    /// The names in the vault root without the configuration.
    fn files(root: &Path) -> Vec<String> {
        std::fs::read_dir(root)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name != ".nixe")
            .collect()
    }

    /// The cases the app runs too (`daily.service.spec.ts`).
    #[test]
    fn the_app_and_the_command_line_share_these_cases() {
        let shared: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/periodic-notes.json")).unwrap();
        let template = shared["template"].as_str().unwrap();
        for case in shared["notes"].as_array().unwrap() {
            let text = |key: &str| case[key].as_str().unwrap();
            let (section, period) = match text("period") {
                "week" => ("weekly", Period::Week),
                _ => ("monthly", Period::Month),
            };
            let config = serde_json::json!({
                "language": text("language"),
                section: { "format": text("format"), "template": "Template" },
            });
            let root = vault(&config.to_string());
            std::fs::write(root.join("Template.md"), template).unwrap();
            let now = format!("{}+01:00", text("now"));
            let path = note(&root, period, &now);
            assert_eq!(path, text("path"), "{case}");
            let written = std::fs::read_to_string(root.join(path)).unwrap();
            assert_eq!(written, text("text"), "{case}");
        }
    }

    #[test]
    fn without_sections_the_defaults_name_the_notes() {
        let root = vault("{}");
        let now = "2026-03-04T09:00:00+01:00";
        assert_eq!(note(&root, Period::Week, now), "2026-W10.md");
        assert_eq!(note(&root, Period::Month, now), "2026-03.md");
        assert_eq!(std::fs::read(root.join("2026-W10.md")).unwrap(), b"");
        let root = vault(r#"{"folders":{"journal":"Tage"}}"#);
        assert_eq!(note(&root, Period::Week, now), "Tage/2026-W10.md");
        assert_eq!(note(&root, Period::Month, now), "Tage/2026-03.md");
    }

    #[test]
    fn each_section_names_its_folder_and_format() {
        let root = vault(
            r#"{"folders":{"journal":"Tage"},"weekly":{"folder":"Weeks","format":"GGGG/[KW]WW"},"monthly":{"folder":"Months","format":"YYYY/MMMM"}}"#,
        );
        let now = "2026-03-04T09:00:00+01:00";
        assert_eq!(note(&root, Period::Week, now), "Weeks/2026/KW10.md");
        assert_eq!(note(&root, Period::Month, now), "Months/2026/March.md");
    }

    #[test]
    fn the_week_at_the_turn_of_the_year_has_one_name_per_language() {
        for (language, format, days) in [
            (
                "en",
                "gggg-[W]ww",
                [
                    ("2026-12-26", "2026-W52"),
                    ("2026-12-27", "2027-W01"),
                    ("2026-12-28", "2027-W01"),
                    ("2027-01-02", "2027-W01"),
                    ("2027-01-03", "2027-W02"),
                ],
            ),
            (
                "de",
                "gggg-[W]ww",
                [
                    ("2026-12-27", "2026-W52"),
                    ("2026-12-28", "2026-W53"),
                    ("2027-01-01", "2026-W53"),
                    ("2027-01-03", "2026-W53"),
                    ("2027-01-04", "2027-W01"),
                ],
            ),
            (
                "en",
                "YYYY-MM-DD",
                [
                    ("2026-12-26", "2026-12-20"),
                    ("2026-12-27", "2026-12-27"),
                    ("2027-01-01", "2026-12-27"),
                    ("2027-01-02", "2026-12-27"),
                    ("2027-01-03", "2027-01-03"),
                ],
            ),
            (
                "en",
                "YYYY-MM [W]WW",
                [
                    ("2026-12-27", "2026-12 W52"),
                    ("2026-12-28", "2026-12 W53"),
                    ("2027-01-01", "2026-12 W53"),
                    ("2027-01-03", "2026-12 W53"),
                    ("2027-01-04", "2027-01 W01"),
                ],
            ),
        ] {
            let root = vault(&format!(
                r#"{{"language":"{language}","weekly":{{"format":"{format}"}}}}"#
            ));
            for (day, name) in days {
                assert_eq!(
                    note(&root, Period::Week, &format!("{day}T12:00:00+01:00")),
                    format!("{name}.md"),
                    "{language} {format} {day}"
                );
            }
        }
    }

    #[test]
    fn the_time_and_the_offset_do_not_split_a_period() {
        // Summer time starts on Sunday 29 March 2026.
        let root = vault(
            r#"{"language":"de","weekly":{"format":"YYYY-MM-DD HHmm ZZ x"},"monthly":{"format":"YYYY-MM HHmm ZZ"}}"#,
        );
        for now in ["2026-03-23T00:00:00+01:00", "2026-03-29T23:59:59+02:00"] {
            assert_eq!(
                note(&root, Period::Week, now),
                "2026-03-23 0000 +0000 1774224000000.md"
            );
            assert_eq!(note(&root, Period::Month, now), "2026-03 0000 +0000.md");
        }
    }

    #[test]
    fn the_template_gets_the_name_the_first_day_and_the_time_of_now() {
        let root = vault(
            r#"{"language":"de","weekly":{"template":"T/Note"},"monthly":{"template":"T/Note.md"}}"#,
        );
        std::fs::create_dir(root.join("T")).unwrap();
        std::fs::write(root.join("T/Note.md"), "{{title}} {{date}} {{time}}\n").unwrap();
        // The month changes inside the week.
        let now = "2026-10-02T14:07:00+02:00";
        append(&root, Period::Week, "- one", now).unwrap();
        append(&root, Period::Week, "- two", "2026-10-04T20:00:00+02:00").unwrap();
        append(&root, Period::Month, "- one", now).unwrap();
        let read = |name: &str| std::fs::read_to_string(root.join(name)).unwrap();
        assert_eq!(
            read("2026-W40.md"),
            "2026-W40 2026-09-28 14:07\n- one\n- two\n"
        );
        assert_eq!(read("2026-10.md"), "2026-10 2026-10-01 14:07\n- one\n");
    }

    #[test]
    fn without_text_the_note_opens_and_an_existing_one_stays() {
        let root = vault("{}");
        let existing = root.join("2026-03.md");
        std::fs::write(&existing, "mine\n").unwrap();
        let (mut opened, mut out) = (None, Vec::new());
        run_with(
            &root,
            Period::Month,
            None,
            at("2026-03-04T09:00:00+01:00"),
            &mut out,
            |note| {
                opened = Some(note.to_path_buf());
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(opened.as_deref(), Some(existing.as_path()));
        assert_eq!(
            String::from_utf8(out).unwrap(),
            format!("{}\n", existing.display())
        );
        assert_eq!(std::fs::read_to_string(existing).unwrap(), "mine\n");
    }

    #[test]
    fn a_failure_names_the_kind_of_note_and_leaves_no_note() {
        let root = vault(
            r#"{"weekly":{"template":"T/Nope"},"monthly":{"format":"[../]YYYY-MM"},"folders":{"journal":"J"}}"#,
        );
        for (period, start, part) in [
            (Period::Week, "weekly note: ", "template T/Nope.md"),
            (Period::Month, "monthly note: ", "not a path in the vault"),
        ] {
            let err = append(&root, period, "x", "2026-03-04T09:00:00+01:00").unwrap_err();
            assert!(
                matches!(&err, CliError::Failed(m) if m.starts_with(start) && m.contains(part)),
                "{err:?}"
            );
        }
        assert_eq!(files(&root), Vec::<String>::new());
    }

    #[test]
    fn an_empty_text_is_a_usage_error_and_leaves_no_note() {
        let root = vault("{}");
        let err = append(&root, Period::Week, "", "2026-03-04T09:00:00+01:00").unwrap_err();
        assert_eq!(err, CliError::Usage("nothing to append".into()));
        assert_eq!(files(&root), Vec::<String>::new());
    }

    #[test]
    fn a_folder_and_a_template_outside_the_vault_are_not_used() {
        // As for `daily`: the value counts as unset.
        let root = vault(
            r#"{"weekly":{"folder":"../Out","template":"../Secret"},"monthly":{"folder":"C:/Out","template":"/../Secret"}}"#,
        );
        let now = "2026-03-04T09:00:00+01:00";
        assert_eq!(note(&root, Period::Week, now), "2026-W10.md");
        assert_eq!(note(&root, Period::Month, now), "2026-03.md");
    }
}
