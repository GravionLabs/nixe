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

#[test]
fn an_input_of_git_lfs_stays_out_of_the_input_commit() {
    let fx = Fx::new();
    fs::write(fx.vault().join(".gitattributes"), "*.png filter=lfs\n").unwrap();
    fx.commit_all("lfs");
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/photo.png", "raw");
    fx.settle(&engine);

    let branches = fx.branches();
    assert_eq!(branches.len(), 1);
    let repo = Repository::open(fx.vault()).unwrap();
    let tip = repo
        .find_branch(&branches[0], BranchType::Local)
        .unwrap()
        .get()
        .peel_to_commit()
        .unwrap();
    for commit in [tip.parent(0).unwrap(), tip.clone()] {
        let tree = commit.tree().unwrap();
        assert!(tree.get_path(Path::new("inbox/photo.png")).is_err());
    }
    let done = fx.events().pop().unwrap();
    assert!(done.reason.is_none(), "not named as dropped: {done:?}");
}
