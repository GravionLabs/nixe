use super::*;
use crate::test_dir::TestDir;

#[test]
fn the_default_level_is_info() {
    assert_eq!(resolve_level(None, None), LevelFilter::Info);
    assert_eq!(
        resolve_level(Some("nonsense"), Some("{}")),
        LevelFilter::Info
    );
    assert_eq!(resolve_level(None, Some("not json")), LevelFilter::Info);
}

#[test]
fn the_environment_wins_over_the_setting() {
    let settings = r#"{"logLevel":"warn"}"#;
    assert_eq!(resolve_level(None, Some(settings)), LevelFilter::Warn);
    assert_eq!(
        resolve_level(Some("DEBUG"), Some(settings)),
        LevelFilter::Debug
    );
    assert_eq!(resolve_level(Some("error"), None), LevelFilter::Error);
}

#[test]
fn only_the_four_levels_are_known() {
    assert_eq!(parse_level(" Info "), Some(LevelFilter::Info));
    assert_eq!(parse_level("trace"), None);
    assert_eq!(parse_level("off"), None);
}

#[test]
fn a_failed_command_logs_its_name_and_one_bounded_line() {
    capture::install();
    command_failed("read_text_file_t410", "no such file\nsecond line");
    assert!(capture::contains(
        "ERROR command read_text_file_t410 failed: no such file second line"
    ));
    command_failed("long_t410", &"x".repeat(MAX_REPORT * 2));
    let line = capture::lines()
        .into_iter()
        .find(|l| l.contains("long_t410"))
        .unwrap();
    assert!(line.chars().count() < MAX_REPORT + 60);
}

#[test]
fn the_text_of_a_note_does_not_reach_the_log() {
    capture::install();
    // The write is refused before it touches the folder; the scratch folder only gives it a path.
    let dir = TestDir::new("nixe-log-t410-");
    // Content that is no settings object is refused without echoing it.
    let note = "Dear diary, the launch code is 0451-t410";
    let err = crate::settings::write_settings(&dir, note).unwrap_err();
    command_failed("write_app_settings", &err);
    assert!(capture::contains("command write_app_settings failed"));
    assert!(!capture::contains("launch code"));
}

#[test]
fn a_frontend_line_keeps_its_level_and_is_one_bounded_line() {
    capture::install();
    frontend_line("warn", "careful t411\nsecond");
    frontend_line("ERROR", "broke t411b");
    frontend_line("nonsense", "odd t411c");
    assert!(capture::contains("WARN frontend: careful t411 second"));
    assert!(capture::contains("ERROR frontend: broke t411b"));
    assert!(capture::contains("INFO frontend: odd t411c"));
    frontend_line("error", &"y".repeat(MAX_REPORT * 2));
    let line = capture::lines()
        .into_iter()
        .find(|l| l.contains("yyyy"))
        .unwrap();
    assert!(line.chars().count() < MAX_REPORT + 60);
}

#[test]
fn a_level_change_applies_but_the_environment_still_wins() {
    assert_eq!(effective_level(None, "debug"), Ok(LevelFilter::Debug));
    assert_eq!(
        effective_level(Some("error"), "debug"),
        Ok(LevelFilter::Error)
    );
    assert_eq!(
        effective_level(Some("nonsense"), "warn"),
        Ok(LevelFilter::Warn)
    );
    assert!(effective_level(None, "trace").is_err());
}

#[test]
fn the_tail_keeps_the_last_lines() {
    assert_eq!(tail_lines("a\nb\nc\nd\n", 2), "c\nd");
    assert_eq!(tail_lines("a\nb", 500), "a\nb");
    assert_eq!(tail_lines("", 3), "");
    assert_eq!(tail_lines("a\nb", 0), "");
}

#[test]
fn the_log_file_is_read_whole_or_by_its_tail() {
    let dir = TestDir::new("nixe-log-t412-");
    // No file yet is an empty log, not an error.
    assert_eq!(read_log(&dir, None), "");
    std::fs::write(log_file(&dir), "one\ntwo\nthree\n").unwrap();
    assert_eq!(read_log(&dir, None), "one\ntwo\nthree\n");
    assert_eq!(read_log(&dir, Some(2)), "two\nthree");
    assert!(log_file(&dir).ends_with("nixe.log"));
}

#[test]
fn a_log_that_cannot_be_opened_reads_as_empty() {
    let dir = TestDir::new("nixe-log-t1999-unreadable-");
    // A file where the directory should be, and a directory where the file should be.
    let blocked = dir.join("blocked");
    std::fs::write(&blocked, "not a directory").unwrap();
    assert_eq!(read_log(&blocked, None), "");
    std::fs::create_dir(log_file(&dir)).unwrap();
    assert_eq!(read_log(&dir, Some(5)), "");
}

#[test]
fn each_platform_has_its_log_directory() {
    let data = PathBuf::from("/data/data/dev.nixe.app/logs");
    let caches = PathBuf::from("/var/app/Library/Caches/dev.nixe.app");
    let of = |platform| log_directory(platform, Some(data.clone()), Some(caches.clone()));
    assert_eq!(of(Platform::Desktop), Some(data.clone()));
    assert_eq!(of(Platform::Android), Some(data.clone()));
    // iOS backs up everything of the container but `Library/Caches` and `tmp`.
    let ios = of(Platform::Ios).unwrap();
    assert_eq!(ios, caches.join("logs"));
    assert!(ios.starts_with("/var/app/Library/Caches"));
    // Never the backed up directory of the plugin, also without a cache directory.
    assert_eq!(log_directory(Platform::Ios, Some(data), None), None);
}

/// Writes `messages` through the formatter of the plugin into `nixe.log` of `dir`.
fn write_lines(dir: &Path, messages: &[&str]) -> String {
    let file = std::fs::File::create(log_file(dir)).unwrap();
    let (_, logger) = fern::Dispatch::new()
        .format(format_line)
        .chain(file)
        .into_log();
    for message in messages {
        logger.log(
            &log::Record::builder()
                .level(log::Level::Warn)
                .target("nixe_lib::t1999")
                .args(format_args!("{message}"))
                .build(),
        );
    }
    logger.flush();
    read_log(dir, None)
}

#[test]
fn every_line_has_the_time_and_the_level() {
    let dir = TestDir::new("nixe-log-t1999-line-");
    let text = write_lines(&dir, &["hello"]);
    let line =
        Regex::new(r"^\[\d{4}-\d\d-\d\d\]\[\d\d:\d\d:\d\d\]\[nixe_lib::t1999\]\[WARN\] hello\n$")
            .unwrap();
    assert!(line.is_match(&text), "{text}");
}

#[test]
fn the_token_of_a_git_url_or_header_is_not_logged() {
    let dir = TestDir::new("nixe-log-t1999-token-");
    let text = write_lines(
        &dir,
        &[
            "fetch of https://me:s3cret-a@git.example.com/a/b.git failed",
            "malformed URL 'https://me:o's3cret-b@github.com/a/b'",
            "https://me:s3c/ret-c@example.com/x and ssh://git:s3@cret-d@example.com/y",
            "http.extraheader AUTHORIZATION: basic s3cret-e",
            r#"{"Proxy-Authorization": "Bearer s3cret-f"}"#,
            "bad credential ghp_s3cretg and github_pat_s3cret_h",
        ],
    );
    for secret in ["s3cret", "s3c/ret", "cret-d"] {
        assert!(!text.contains(secret), "{text}");
    }
    assert!(text.contains("fetch of https://***@git.example.com/a/b.git failed"));
    assert!(text.contains("AUTHORIZATION: ***"));
    assert!(text.contains("bad credential *** and ***"));
    // A URL without a login stays as it is.
    assert_eq!(
        redact("https://example.com/a.git"),
        "https://example.com/a.git"
    );
}

#[test]
fn a_long_error_is_redacted_before_it_is_cut() {
    let url = "https://me:s3cret-long@example.com/a.git";
    // The cut falls between the token and its `@`.
    let before = "x".repeat(MAX_REPORT - url.find('@').unwrap());
    let line = one_line(&format!("{before}{url}"));
    assert!(!line.contains("s3cret"), "{line}");
}
