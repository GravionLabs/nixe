//! `nixe daily` (#80): the daily note of today, from `.obsidian/daily-notes.json` (folder, date
//! format, template). The date format is Moment.js, as in `src/app/core/templates/template-core.ts`.

use std::io::Write;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};

use crate::cli::CliError;
use crate::cli_write::{appended, open_in_viewer};
pub use crate::moment::format_moment;
use crate::{fileops, write};

const DEFAULT_FORMAT: &str = "YYYY-MM-DD";
const DEFAULT_TIME_FORMAT: &str = "HH:mm";

/// Replaces `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}` and `{{time:FORMAT}}`; other
/// `{{…}}` text stays.
pub fn expand_template(text: &str, title: &str, now: &DateTime<FixedOffset>) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let inner = &after[..end];
        let (name, format) = match inner.split_once(':') {
            Some((n, f)) => (n.trim(), Some(f.trim())),
            None => (inner.trim(), None),
        };
        let replacement = match name {
            "title" if format.is_none() => Some(title.to_string()),
            "date" | "time" => {
                let fallback = if name == "date" {
                    DEFAULT_FORMAT
                } else {
                    DEFAULT_TIME_FORMAT
                };
                Some(format_moment(
                    now,
                    format.filter(|f| !f.is_empty()).unwrap_or(fallback),
                ))
            }
            _ => None,
        };
        match replacement {
            Some(r) => out.push_str(&r),
            None => out.push_str(&rest[start..start + 2 + end + 2]),
        }
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    out
}

/// The vault-relative path of the daily note of `now`; refuses a path outside the vault.
pub fn daily_path(
    config: &fileops::DailyNotesConfig,
    now: &DateTime<FixedOffset>,
) -> Result<String, CliError> {
    let name = format_moment(now, config.format.as_deref().unwrap_or(DEFAULT_FORMAT));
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
    let rel = daily_path(config, now)?;
    let target = root.join(&rel);
    if target.is_file() {
        return Ok(target);
    }
    let text = new_text(root, config, &rel, now)?;
    if let Some(dir) = target.parent() {
        fileops::create_dir(root, dir).map_err(failed)?;
    }
    let write_root = write::write_root(Some(root), None, &target).map_err(failed)?;
    write::write_text_file(&write_root, &target, &text).map_err(failed)?;
    Ok(target)
}

/// The text a missing daily note `rel` starts with: the expanded template, else nothing.
pub(crate) fn new_text(
    root: &Path,
    config: &fileops::DailyNotesConfig,
    rel: &str,
    now: &DateTime<FixedOffset>,
) -> Result<String, CliError> {
    let template = match &config.template {
        Some(t) => {
            let t = if t.to_lowercase().ends_with(".md") {
                t.clone()
            } else {
                format!("{t}.md")
            };
            let file = root.join(&t);
            std::fs::read_to_string(&file)
                .map_err(|e| CliError::Failed(format!("template {t}: {e}")))?
        }
        None => String::new(),
    };
    let title = Path::new(rel)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(expand_template(&template, &title, now))
}

/// `nixe daily [--append text]`: prints the path of today's daily note. With text it is appended
/// (the note is created from its template first); without, the note opens in the viewer.
pub fn run(
    root: &Path,
    append: Option<&str>,
    now: DateTime<FixedOffset>,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    let target = ensure(root, &now)?;
    if let Some(text) = append {
        if text.is_empty() {
            return Err(CliError::Usage("nothing to append".into()));
        }
        let existing = std::fs::read_to_string(&target)
            .map_err(|e| CliError::Failed(format!("{}: {e}", target.display())))?;
        let write_root = write::write_root(Some(root), None, &target).map_err(failed)?;
        write::write_text_file(&write_root, &target, &appended(existing, text)).map_err(failed)?;
    }
    writeln!(out, "{}", target.display()).map_err(failed)?;
    if append.is_none() {
        open_in_viewer(&target)?;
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
        assert_eq!(format_moment(&d, "YYYY-MM-DD"), "2026-03-02");
        assert_eq!(
            format_moment(&d, "YYYY/MM/YYYY-MM-DD"),
            "2026/03/2026-03-02"
        );
        assert_eq!(
            format_moment(&d, "dddd, MMMM Do YYYY"),
            "Monday, March 2nd 2026"
        );
        assert_eq!(
            format_moment(&d, "[Week] W · hh:mm A Z"),
            "Week 10 · 02:07 PM +01:00"
        );
        assert_eq!(format_moment(&d, "DDDD YY E"), "061 26 1");
    }

    #[test]
    fn expands_template_variables() {
        let d = at(2026, 3, 2, 14, 7);
        let t = "# {{title}} {{date}} {{ time }} {{date:dddd}} {{unknown}} {{";
        assert_eq!(
            expand_template(t, "2026-03-02", &d),
            "# 2026-03-02 2026-03-02 14:07 Monday {{unknown}} {{"
        );
    }

    #[test]
    fn builds_the_path_and_refuses_escapes() {
        let d = at(2026, 3, 2, 14, 7);
        let mut config = fileops::DailyNotesConfig::default();
        assert_eq!(daily_path(&config, &d).unwrap(), "2026-03-02.md");
        config.folder = Some("Journal".into());
        config.format = Some("YYYY/MM/YYYY-MM-DD".into());
        assert_eq!(
            daily_path(&config, &d).unwrap(),
            "Journal/2026/03/2026-03-02.md"
        );
        config.folder = Some("../out".into());
        assert!(daily_path(&config, &d).is_err());
    }

    fn tmp(name: &str) -> TestDir {
        let dir = TestDir::new(&format!("nixe-daily-{name}-"));
        std::fs::create_dir_all(dir.join(".obsidian")).unwrap();
        dir
    }

    #[test]
    fn creates_from_the_template_then_appends() {
        let root = tmp("run");
        std::fs::write(
            root.join(".obsidian/daily-notes.json"),
            r#"{"folder":"Journal","format":"YYYY/MM/YYYY-MM-DD","template":"Templates/Daily"}"#,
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
    fn a_missing_template_fails_without_creating_the_note() {
        let root = tmp("missing");
        std::fs::write(
            root.join(".obsidian/daily-notes.json"),
            r#"{"template":"Nope"}"#,
        )
        .unwrap();
        let err = run(&root, Some("x"), at(2026, 3, 2, 1, 1), &mut Vec::new()).unwrap_err();
        assert!(matches!(err, CliError::Failed(m) if m.contains("Nope")));
        assert!(!root.join("2026-03-02.md").exists());
    }
}
