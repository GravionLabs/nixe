use super::*;
use crate::test_dir::TestDir;
use chrono::TimeZone;
use std::fs;

mod kinds;

fn now() -> DateTime<FixedOffset> {
    FixedOffset::east_opt(3600)
        .unwrap()
        .with_ymd_and_hms(2026, 12, 5, 14, 0, 0)
        .unwrap()
}

struct Setup {
    _dir: TestDir,
    queue: PathBuf,
    root: PathBuf,
    data: PathBuf,
}

fn setup() -> Setup {
    let dir = TestDir::new("nixe-share-");
    let queue = dir.join("group").join(DIR);
    let root = dir.join("vault");
    let data = dir.join("data");
    for d in [&queue, &root, &data] {
        fs::create_dir_all(d).unwrap();
    }
    let root = dunce::canonicalize(&root).unwrap();
    Setup {
        _dir: dir,
        queue,
        root,
        data,
    }
}

/// The drain without a page: every fetch fails, so the notes hold what the entry says.
fn drain(
    queue: &Path,
    root: &Path,
    app_data: &Path,
    now: &DateTime<FixedOffset>,
) -> Result<Report, String> {
    drain_with(queue, root, app_data, &config(""), now, &|_| {
        Err("offline".into())
    })
}

/// The capture settings of an app whose capture target is the daily note.
fn config(settings: &str) -> capture::Config {
    capture::parse_config(Some(settings))
}

fn put(queue: &Path, name: &str, json: &str) {
    fs::write(queue.join(name), json).unwrap();
}

fn left(queue: &Path) -> Vec<String> {
    entry_files(queue)
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect()
}

#[test]
fn an_entry_becomes_a_link_note_and_is_removed() {
    let s = setup();
    put(
        &s.queue,
        "1-a.json",
        r#"{"version":1,"url":"https://www.example.org/a/?utm_source=x","title":"  An  article: one ","shared":"2026-12-04T08:15:00+01:00"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let path = s.root.join("Links").join("An article- one.md");
    assert_eq!(
        report,
        vec![("1-a.json".into(), Outcome::Saved(Kind::Link, path.clone()))]
    );
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "---\ntype: link\nurl: https://www.example.org/a\ntitle: 'An article: one'\ntags: []\n\
         saved: 2026-12-04T08:15:00+01:00\nstatus: unread\nsite: example.org\n---\n\n## Notes\n"
    );
    assert!(left(&s.queue).is_empty());
    assert_eq!(last_note(&report), Some(path.as_path()));
}

#[test]
fn without_title_and_time_the_host_and_now_stand_in() {
    let s = setup();
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/x"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let path = s.root.join("Links").join("example.org.md");
    assert_eq!(report[0].1, Outcome::Saved(Kind::Link, path.clone()));
    let text = fs::read_to_string(path).unwrap();
    assert!(text.contains("title: example.org\n"), "{text}");
    assert!(
        text.contains("saved: 2026-12-05T14:00:00+01:00\n"),
        "{text}"
    );
}

#[test]
fn the_links_role_names_the_folder() {
    let s = setup();
    fs::create_dir_all(s.root.join(".nixe")).unwrap();
    fs::write(
        s.root.join(".nixe/config.json"),
        r#"{"folders":{"links":{"path":"Reading"}}}"#,
    )
    .unwrap();
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/","title":"T"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    assert_eq!(
        report[0].1,
        Outcome::Saved(Kind::Link, s.root.join("Reading").join("T.md"))
    );
}

#[test]
fn a_url_saved_already_gives_the_existing_note() {
    let s = setup();
    fs::create_dir_all(s.root.join("Links")).unwrap();
    let existing = s.root.join("Links").join("Old.md");
    fs::write(
        &existing,
        "---\ntype: link\nurl: https://example.org/a\ntitle: Old\n---\n",
    )
    .unwrap();
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/a/#top","title":"New"}"#,
    );
    // Twice in one run: the second finds the note of the first.
    put(
        &s.queue,
        "2.json",
        r#"{"version":1,"url":"https://example.org/b","title":"B"}"#,
    );
    put(
        &s.queue,
        "3.json",
        r#"{"version":1,"url":"https://example.org/b?utm_medium=s","title":"B again"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let b = s.root.join("Links").join("B.md");
    assert_eq!(
        report,
        vec![
            ("1.json".into(), Outcome::Existing(existing.clone())),
            ("2.json".into(), Outcome::Saved(Kind::Link, b.clone())),
            ("3.json".into(), Outcome::Existing(b.clone())),
        ]
    );
    assert!(!s.root.join("Links").join("New.md").exists());
    assert!(!s.root.join("Links").join("B again.md").exists());
    assert!(left(&s.queue).is_empty());
    assert_eq!(last_note(&report), Some(b.as_path()));
}

#[test]
fn unreadable_entries_are_skipped_and_stay() {
    let s = setup();
    put(&s.queue, "1.json", "{not json");
    put(
        &s.queue,
        "2.json",
        r#"{"version":3,"url":"https://example.org/new","title":"N"}"#,
    );
    put(&s.queue, "3.json", r#"{"url":"https://example.org/none"}"#);
    put(
        &s.queue,
        "4.json",
        r#"{"version":1,"url":"file:///etc/passwd"}"#,
    );
    put(&s.queue, "5.json", r#"{"version":1,"title":"no url"}"#);
    put(
        &s.queue,
        "6.json",
        r#"{"version":1,"url":"https://example.org/ok","title":"Ok"}"#,
    );
    put(&s.queue, "7.partial", "partly written");
    put(&s.queue, ".8.json", "hidden");
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let outcomes: Vec<_> = report.iter().map(|(n, o)| (n.as_str(), o)).collect();
    assert_eq!(outcomes.len(), 6);
    for (name, outcome) in &outcomes[..5] {
        assert!(
            matches!(outcome, Outcome::Skipped(_)),
            "{name}: {outcome:?}"
        );
    }
    assert_eq!(
        outcomes[1].1,
        &Outcome::Skipped("version 3 is not known".into())
    );
    assert_eq!(outcomes[2].1, &Outcome::Skipped("no version".into()));
    assert_eq!(
        outcomes[5],
        (
            "6.json",
            &Outcome::Saved(Kind::Link, s.root.join("Links").join("Ok.md"))
        )
    );
    assert_eq!(
        left(&s.queue),
        ["1.json", "2.json", "3.json", "4.json", "5.json"]
    );
    assert!(s.queue.join("7.partial").exists());
}

#[test]
fn an_entry_whose_note_cannot_be_written_stays() {
    let s = setup();
    // A file where the folder of the link notes should be.
    fs::write(s.root.join("Links"), "").unwrap();
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/a","title":"A"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    assert!(matches!(report[0].1, Outcome::Skipped(_)), "{report:?}");
    assert_eq!(left(&s.queue), ["1.json"]);
    assert_eq!(last_note(&report), None);
}

#[test]
fn a_missing_or_empty_queue_does_nothing() {
    let s = setup();
    assert!(drain(&s.queue.join("none"), &s.root, &s.data, &now())
        .unwrap()
        .is_empty());
    assert!(drain(&s.queue, &s.root, &s.data, &now())
        .unwrap()
        .is_empty());
    assert!(!s.root.join("Links").exists());
}

#[test]
fn pending_counts_the_entries_a_run_can_read() {
    let s = setup();
    assert_eq!(pending(&s.queue.join("none")), 0);
    assert_eq!(pending(&s.queue), 0);
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/"}"#,
    );
    put(
        &s.queue,
        "2.json",
        r#"{"version":2,"kind":"text","text":"hi"}"#,
    );
    put(&s.queue, "3.jpg", "bytes");
    put(
        &s.queue,
        "3.json",
        r#"{"version":2,"kind":"image","file":"3.jpg"}"#,
    );
    put(&s.queue, "4.json", "{not json");
    put(
        &s.queue,
        "5.json",
        r#"{"version":2,"kind":"text","text":"  "}"#,
    );
    put(
        &s.queue,
        "6.json",
        r#"{"version":2,"kind":"image","file":"gone.jpg"}"#,
    );
    assert_eq!(pending(&s.queue), 3);
    // Counting takes nothing out of the queue.
    assert_eq!(left(&s.queue).len(), 6);
}

#[test]
fn saved_count_leaves_out_the_skipped_entries() {
    let report = vec![
        ("1".into(), Outcome::Saved(Kind::Image, PathBuf::from("a"))),
        ("2".into(), Outcome::Existing(PathBuf::from("b"))),
        ("3".into(), Outcome::Skipped("no".into())),
    ];
    assert_eq!(saved_count(&report), 2);
    assert_eq!(saved_count(&Vec::new()), 0);
}

/// The app, `main.mm` and the share extension name one app group, folder and version.
#[test]
fn the_xcode_project_agrees_with_the_core() {
    let apple = Path::new(env!("CARGO_MANIFEST_DIR")).join("gen/apple");
    let read = |rel: &str| fs::read_to_string(apple.join(rel)).unwrap();
    for entitlements in [
        "nixe_iOS/nixe_iOS.entitlements",
        "ShareExtension/ShareExtension.entitlements",
    ] {
        let text = read(entitlements);
        assert!(
            text.contains("com.apple.security.application-groups"),
            "{entitlements}"
        );
        assert!(
            text.contains(&format!("<string>{APP_GROUP}</string>")),
            "{entitlements}"
        );
    }
    let main = read("Sources/nixe/main.mm");
    assert!(main.contains(&format!("@\"{APP_GROUP}\"")), "{main}");
    assert!(main.contains(&format!("\"{CONTAINER_ENV}\"")), "{main}");
    let swift = read("ShareExtension/ShareViewController.swift");
    assert!(swift.contains(&format!("appGroup = \"{APP_GROUP}\"")));
    assert!(swift.contains(&format!("queueDir = \"{DIR}\"")));
    assert!(swift.contains(&format!("version = {VERSION}\n")));
    // Images (#1398): entries of the version that names the kind, up to 20 per share.
    assert!(swift.contains(&format!("kindsVersion = {KINDS_VERSION}\n")));
    assert!(swift.contains("maxImages = 20\n"));
    let plist = read("ShareExtension/Info.plist");
    assert!(plist.contains(
        "<key>NSExtensionActivationSupportsImageWithMaxCount</key>\n\t\t\t\t<integer>20</integer>"
    ));
    let project = read("project.yml");
    assert!(project.contains("NSExtensionActivationSupportsImageWithMaxCount: 20"));
    assert_eq!(project.matches(APP_GROUP).count(), 2, "{project}");
    assert!(project.contains("- target: ShareExtension"));
}

#[test]
fn the_queue_lies_in_the_container_of_the_app_group() {
    // The only test that touches the variable.
    std::env::set_var(CONTAINER_ENV, "/group");
    assert_eq!(
        container_queue_dir(),
        Some(PathBuf::from("/group").join(DIR))
    );
    std::env::set_var(CONTAINER_ENV, "");
    assert_eq!(container_queue_dir(), None);
    std::env::remove_var(CONTAINER_ENV);
    assert_eq!(container_queue_dir(), None);
}

const PAGE: &str = "<html><head><title>Page title</title>\
    <meta name=\"description\" content=\"About it\"><meta property=\"og:site_name\" content=\"Site\">\
    </head><body><article><h1>Page title</h1><p>The text of the page is long enough to read. \
    It has two sentences, and more words than a stub.</p></article></body></html>";

#[test]
fn a_fetched_page_fills_the_note() {
    let s = setup();
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/p","title":"Shared"}"#,
    );
    let fetcher = |url: &str| {
        assert_eq!(url, "https://example.org/p");
        Ok(fetch::Page {
            bytes: PAGE.as_bytes().to_vec(),
            content_type: Some("text/html; charset=utf-8".into()),
        })
    };
    let report = drain_with(&s.queue, &s.root, &s.data, &config(""), &now(), &fetcher).unwrap();
    let Outcome::Saved(Kind::Link, path) = &report[0].1 else {
        panic!("{report:?}")
    };
    let text = fs::read_to_string(path).unwrap();
    assert!(text.contains("title: Page title\n"), "{text}");
    assert!(text.contains("description: About it\n"), "{text}");
    assert!(text.contains("site: Site\n"), "{text}");
    assert!(text.contains("## Archive"), "{text}");
    assert!(text.contains("The text of the page"), "{text}");
    assert!(left(&s.queue).is_empty());
}

#[test]
fn a_failed_fetch_keeps_the_url_and_the_shared_title() {
    let s = setup();
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/p","title":"Shared","shared":"2026-12-04T08:15:00+01:00"}"#,
    );
    let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
    let Outcome::Saved(Kind::Link, path) = &report[0].1 else {
        panic!("{report:?}")
    };
    let text = fs::read_to_string(path).unwrap();
    assert!(text.contains("url: https://example.org/p\n"), "{text}");
    assert!(text.contains("title: Shared\n"), "{text}");
    assert!(!text.contains("## Archive"), "{text}");
    assert!(left(&s.queue).is_empty());
}

#[test]
fn a_pdf_keeps_the_shared_title_without_reader_text() {
    let s = setup();
    put(
        &s.queue,
        "1.json",
        r#"{"version":1,"url":"https://example.org/a.pdf","title":"Paper"}"#,
    );
    let fetcher = |_: &str| {
        Ok(fetch::Page {
            bytes: b"%PDF-1.7".to_vec(),
            content_type: Some("application/pdf".into()),
        })
    };
    let report = drain_with(&s.queue, &s.root, &s.data, &config(""), &now(), &fetcher).unwrap();
    let Outcome::Saved(Kind::Link, path) = &report[0].1 else {
        panic!("{report:?}")
    };
    let text = fs::read_to_string(path).unwrap();
    assert!(text.contains("title: Paper\n"), "{text}");
    assert!(!text.contains("%PDF"), "{text}");
}
