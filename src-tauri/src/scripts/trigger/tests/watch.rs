//! What Nixe reads of the `triggers` of a script.

use super::*;

#[test]
fn watch_entries_are_folders_with_subfolders_or_globs_inside_the_vault() {
    let set = matcher(&["inbox".into()]).unwrap();
    assert!(set.is_match("inbox/a.md"));
    assert!(set.is_match("inbox/sub/b.pdf"));
    assert!(!set.is_match("inboxes/a.md"));
    assert!(!set.is_match("notes/inbox/a.md"));

    let set = matcher(&["./clips/*.md".into()]).unwrap();
    assert!(set.is_match("clips/a.md"));
    assert!(!set.is_match("clips/a.pdf"));

    for bad in ["", ".", "/abs", "../out", "a/../../b", "c:/x"] {
        assert!(matcher(&[bad.into()]).is_err(), "{bad}");
    }

    let parsed = watch_entries(&serde_json::json!([
        { "watch": "inbox" },
        { "schedule": "0 8 * * *" },
        { "other": 1 },
        { "watch": 3 }
    ]));
    assert_eq!(parsed.watch, ["inbox"]);
    let codes: Vec<_> = parsed.ignored.iter().map(|r| r.code).collect();
    assert_eq!(
        codes,
        [
            ReasonCode::ScheduleIgnored,
            ReasonCode::TriggerIgnored,
            ReasonCode::WatchNotText
        ]
    );
    for (bad, code) in [
        (".", ReasonCode::WatchRoot),
        ("/abs", ReasonCode::WatchNotRelative),
        ("../out", ReasonCode::WatchOutside),
        ("a[", ReasonCode::WatchPattern),
    ] {
        let reason = matcher(&[bad.into()]).unwrap_err();
        assert_eq!(reason.code, code, "{bad}");
        assert_eq!(reason.params["entry"], bad);
    }

    assert!(candidate("inbox/a.md"));
    assert!(!candidate("inbox/.a.md"));
    assert!(!candidate(".git/config"));
    assert!(!candidate("inbox/a.md.nixe-tmp"));
}
