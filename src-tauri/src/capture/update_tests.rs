//! Quick capture to a daily note that is saved between the read and the write.

use chrono::{DateTime, FixedOffset, TimeZone};

use super::*;
use crate::test_dir::TestDir;

fn at() -> DateTime<FixedOffset> {
    FixedOffset::east_opt(0)
        .unwrap()
        .with_ymd_and_hms(2026, 3, 2, 14, 7, 5)
        .unwrap()
}

fn tmp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-capture-{name}-"))
}

fn daily() -> Config {
    Config {
        shortcut: "X".into(),
        target: Target::Daily,
        inbox: String::new(),
        template: String::new(),
        vault: None,
        daily: fileops::DailyNotesConfig::default(),
    }
}

#[test]
fn the_daily_note_gets_the_text_on_a_version_saved_in_between() {
    let root = tmp("in-between");
    let note = root.join("2026-03-02.md");
    std::fs::write(&note, "start\n").unwrap();
    let mut reads = 0;
    save_with(&root, &daily(), "mine", &at(), |existing, text| {
        reads += 1;
        if reads == 1 {
            std::fs::write(&note, "saved\n").unwrap();
        }
        appended(existing, text)
    })
    .unwrap();
    assert_eq!(std::fs::read_to_string(note).unwrap(), "saved\nmine\n");
}

#[test]
fn capture_fails_and_writes_nothing_when_the_daily_note_keeps_changing() {
    let root = tmp("keeps-changing");
    let note = root.join("2026-03-02.md");
    std::fs::write(&note, "start\n").unwrap();
    let mut reads = 0;
    let err = save_with(&root, &daily(), "mine", &at(), |existing, text| {
        reads += 1;
        std::fs::write(&note, format!("saved {reads}\n")).unwrap();
        appended(existing, text)
    })
    .unwrap_err();
    assert!(err.contains("changed on disk"), "{err}");
    assert_eq!(std::fs::read_to_string(note).unwrap(), "saved 5\n");
}
