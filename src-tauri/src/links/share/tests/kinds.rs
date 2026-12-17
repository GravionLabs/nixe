//! The entries of version 2: `link`, `text` and `image`.

use super::*;
use std::fs;

#[test]
fn a_text_becomes_a_note_of_the_capture_inbox_and_is_removed() {
    let s = setup();
    fs::write(s.root.join("T.md"), "# Shared\n{{content}}\n").unwrap();
    put(
        &s.queue,
        "1.json",
        r#"{"version":2,"kind":"text","text":"Buy milk","shared":"2026-12-04T08:15:30+01:00"}"#,
    );
    let settings = config(r#"{"captureTarget":"daily","captureInbox":"In","captureTemplate":"T"}"#);
    let report = drain_with(&s.queue, &s.root, &s.data, &settings, &now(), &|_| {
        panic!("a text has no page")
    })
    .unwrap();
    let path = s.root.join("In").join("2026-12-04 081530.md");
    assert_eq!(
        report,
        vec![("1.json".into(), Outcome::Saved(Kind::Text, path.clone()))]
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "# Shared\nBuy milk\n");
    assert!(left(&s.queue).is_empty());
    assert_eq!(last_note(&report), Some(path.as_path()));
}

#[test]
fn the_subject_of_a_text_is_its_first_line_unless_it_repeats_the_text() {
    let s = setup();
    put(
        &s.queue,
        "1.json",
        r#"{"version":2,"kind":"text","text":"Body","subject":" Topic "}"#,
    );
    put(
        &s.queue,
        "2.json",
        r#"{"version":2,"kind":"text","text":"Same","subject":"Same"}"#,
    );
    drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let read = |name: &str| fs::read_to_string(s.root.join("Inbox").join(name)).unwrap();
    assert_eq!(read("2026-12-05 140000.md"), "Topic\n\nBody\n");
    assert_eq!(read("2026-12-05 140000 2.md"), "Same\n");
}

#[test]
fn an_image_goes_into_the_inbox_and_leaves_the_queue_with_its_entry() {
    let s = setup();
    fs::write(s.queue.join("a.png"), "pixels").unwrap();
    fs::write(s.queue.join("b.png"), "more").unwrap();
    put(
        &s.queue,
        "1.json",
        r#"{"version":2,"kind":"image","file":"a.png","name":"Holiday.png"}"#,
    );
    put(
        &s.queue,
        "2.json",
        r#"{"version":2,"kind":"image","file":"b.png"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let inbox = s.root.join("Inbox");
    assert_eq!(
        report,
        vec![
            (
                "1.json".into(),
                Outcome::Saved(Kind::Image, inbox.join("Holiday.png"))
            ),
            (
                "2.json".into(),
                Outcome::Saved(Kind::Image, inbox.join("b.png"))
            ),
        ]
    );
    assert_eq!(fs::read(inbox.join("Holiday.png")).unwrap(), b"pixels");
    assert_eq!(fs::read_dir(&s.queue).unwrap().count(), 0);
    assert_eq!(last_note(&report), None);
}

#[test]
fn the_last_note_is_the_last_link_or_text_and_no_image() {
    let s = setup();
    put(
        &s.queue,
        "1.json",
        r#"{"version":2,"kind":"text","text":"T"}"#,
    );
    fs::write(s.queue.join("a.png"), "pixels").unwrap();
    put(
        &s.queue,
        "2.json",
        r#"{"version":2,"kind":"image","file":"a.png"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    assert_eq!(
        last_note(&report),
        Some(s.root.join("Inbox").join("2026-12-05 140000.md").as_path())
    );
}

#[test]
fn a_link_of_version_2_becomes_a_link_note() {
    let s = setup();
    put(
        &s.queue,
        "1.json",
        r#"{"version":2,"kind":"link","url":"https://example.org/a","title":"A"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let path = s.root.join("Links").join("A.md");
    assert_eq!(report[0].1, Outcome::Saved(Kind::Link, path));
    assert!(left(&s.queue).is_empty());
}

#[test]
fn a_bad_entry_of_version_2_is_skipped_and_stays() {
    let s = setup();
    fs::write(s.root.join("secret.png"), "secret").unwrap();
    fs::create_dir(s.queue.join("folder.png")).unwrap();
    let entries = [
        r#"{"version":2,"kind":"video","file":"a.mp4"}"#,
        r#"{"version":2,"text":"no kind"}"#,
        r#"{"version":2,"kind":"image","file":"gone.png"}"#,
        r#"{"version":2,"kind":"image","file":"../../vault/secret.png"}"#,
        r#"{"version":2,"kind":"image","file":"folder.png"}"#,
        r#"{"version":2,"kind":"image","file":"1.json"}"#,
        r#"{"version":2,"kind":"text","text":" \n "}"#,
        r#"{"version":2,"kind":"link","url":"file:///etc/passwd"}"#,
    ];
    for (n, entry) in entries.iter().enumerate() {
        put(&s.queue, &format!("{n}.json"), entry);
    }
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    for (name, outcome) in &report {
        assert!(
            matches!(outcome, Outcome::Skipped(_)),
            "{name}: {outcome:?}"
        );
    }
    assert_eq!(left(&s.queue).len(), entries.len());
    assert!(!s.root.join("Inbox").join("secret.png").exists());
    assert!(!s.root.join("Inbox").join("1.json").exists());
}

#[test]
fn a_text_or_an_image_that_cannot_be_written_stays() {
    let s = setup();
    // A file where the inbox should be.
    fs::write(s.root.join("Inbox"), "").unwrap();
    put(
        &s.queue,
        "1.json",
        r#"{"version":2,"kind":"text","text":"T"}"#,
    );
    fs::write(s.queue.join("a.png"), "pixels").unwrap();
    put(
        &s.queue,
        "2.json",
        r#"{"version":2,"kind":"image","file":"a.png"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    assert!(
        report.iter().all(|(_, o)| matches!(o, Outcome::Skipped(_))),
        "{report:?}"
    );
    assert_eq!(left(&s.queue), ["1.json", "2.json"]);
    assert!(s.queue.join("a.png").exists());
}

#[test]
fn the_app_settings_name_the_capture_inbox() {
    let s = setup();
    fs::write(s.data.join("settings.json"), r#"{"captureInbox":"Mine"}"#).unwrap();
    assert_eq!(capture_config(Some(&s.data)).inbox, "Mine");
    assert_eq!(capture_config(Some(&s.data.join("none"))).inbox, "");
    assert_eq!(capture_config(None).inbox, "");
}
