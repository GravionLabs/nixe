mod again;
mod reader;

use super::*;
use crate::links::fetch::Page;
use crate::links::render::{RenderError, Rendered};
use crate::links::{save_link, ClipRequest};
use crate::test_dir::TestDir;
use std::cell::RefCell;
use std::sync::Arc;

const PAGE: &str = r#"<html><head><title>Page title</title></head><body><article><p>Hello there, this is a page with enough text to be an article.</p></article></body></html>"#;

fn page(_: &str) -> Result<Page, String> {
    Ok(Page {
        bytes: PAGE.as_bytes().to_vec(),
        content_type: Some("text/html".into()),
    })
}

fn down(_: &str) -> Result<Page, String> {
    Err("network unreachable".into())
}

/// Answers every format with its name as bytes, except the formats in `unsupported`.
struct FakeRenderer {
    unsupported: Vec<Format>,
    calls: RefCell<Vec<String>>,
    /// Runs before the answer: the user renames the note meanwhile.
    meanwhile: Box<dyn Fn()>,
    /// The DOM of the rendered page.
    dom: Option<String>,
}

impl FakeRenderer {
    fn new() -> Self {
        Self {
            unsupported: Vec::new(),
            calls: RefCell::new(Vec::new()),
            meanwhile: Box::new(|| {}),
            dom: None,
        }
    }
}

impl Renderer for FakeRenderer {
    fn render(&self, url: &str, formats: &[Format], dom: bool) -> Rendered {
        self.calls.borrow_mut().push(url.to_string());
        (self.meanwhile)();
        let files = formats
            .iter()
            .map(|f| {
                let result = if self.unsupported.contains(f) {
                    Err(RenderError::Failed(format!(
                        "{} is not available on this platform yet",
                        f.name()
                    )))
                } else {
                    Ok(f.name().as_bytes().to_vec())
                };
                (*f, result)
            })
            .collect();
        Rendered {
            files,
            dom: dom.then(|| self.dom.clone().ok_or(RenderError::Failed("no DOM".into()))),
        }
    }
}

/// A clock that counts the minutes from 09:00.
fn clock() -> Clock {
    let tick = std::sync::atomic::AtomicI64::new(0);
    Box::new(move || {
        let n = tick.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        DateTime::parse_from_rfc3339("2026-12-04T09:00:00+01:00").unwrap()
            + chrono::Duration::minutes(n)
    })
}

struct Fixture {
    root: TestDir,
    data: PathBuf,
    queue: Queue,
    events: Arc<Mutex<Vec<Changed>>>,
}

fn fixture(archive: &str) -> Fixture {
    let root = TestDir::nested("nixe-link-queue-", "vault");
    std::fs::create_dir_all(root.join(".nixe")).unwrap();
    let config = format!(r#"{{"links":{{"archive":{archive}}}}}"#);
    std::fs::write(root.join(".nixe/config.json"), config).unwrap();
    let data = root.with_extension("data");
    let events = Arc::new(Mutex::new(Vec::new()));
    let seen = events.clone();
    let queue = Queue::new(
        data.clone(),
        clock(),
        Box::new(move |c| seen.lock().unwrap().push(c.clone())),
    );
    Fixture {
        root,
        data,
        queue,
        events,
    }
}

impl Fixture {
    /// Saves `url` like the New Link dialog and queues its copies.
    fn save(&self, url: &str) -> PathBuf {
        let now = DateTime::parse_from_rfc3339("2026-12-04T09:00:00+01:00").unwrap();
        let request = ClipRequest {
            url: url.into(),
            ..ClipRequest::default()
        };
        let (saved, deferred) = save_link(&self.root, &self.data, request, &now, &page).unwrap();
        assert!(saved.archiving);
        self.queue.enqueue(deferred.unwrap());
        PathBuf::from(saved.path)
    }

    fn state(&self, note: &str) -> BTreeMap<String, FormatState> {
        self.queue.states(&self.root)[note].formats.clone()
    }
}

fn unavailable(reason: &str) -> FormatState {
    FormatState::Unavailable {
        reason: reason.into(),
    }
}

#[test]
fn the_note_is_saved_first_and_the_copies_come_from_the_queue() {
    let f = fixture(r#"["html","screenshot"]"#);
    let note = f.save("https://example.com/a");
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(!text.contains("archive:"), "{text}");
    assert!(!f.root.join("Links/.archive").exists());
    let queued = BTreeMap::from([
        ("html".to_string(), FormatState::Queued),
        ("screenshot".to_string(), FormatState::Queued),
    ]);
    assert_eq!(f.state("Links/Page title.md"), queued);

    let renderer = FakeRenderer::new();
    f.queue.run_until_idle(&Worker {
        fetcher: &down,
        renderer: Some(&renderer),
    });
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(
        text.contains("archive:\n  - .archive/Page title.html\n  - .archive/Page title.png\n"),
        "{text}"
    );
    assert!(text.contains("## Notes"), "{text}");
    let html = std::fs::read_to_string(f.root.join("Links/.archive/Page title.html")).unwrap();
    assert!(html.contains("Hello there"), "{html}");
    let png = std::fs::read(f.root.join("Links/.archive/Page title.png")).unwrap();
    assert_eq!(png, b"screenshot");
    assert_eq!(*renderer.calls.borrow(), vec!["https://example.com/a"]);
    let done = BTreeMap::from([
        ("html".to_string(), FormatState::Done),
        ("screenshot".to_string(), FormatState::Done),
    ]);
    assert_eq!(f.state("Links/Page title.md"), done);
    let events = f.events.lock().unwrap();
    assert_eq!(events.len(), 3, "{events:?}");
    assert_eq!(events[2].note, "Links/Page title.md");
    assert_eq!(events[2].formats, done);
    assert_eq!(events[2].root, crate::path_to_string(&f.root));
}

#[test]
fn a_format_the_platform_cannot_make_is_unavailable_with_its_reason() {
    let f = fixture(r#"["screenshot","pdf"]"#);
    let note = f.save("https://example.com/a");
    let mut renderer = FakeRenderer::new();
    // The case of Windows: no screenshot, and the PDF of the same job is still made.
    renderer.unsupported = vec![Format::Screenshot];
    f.queue.run_until_idle(&Worker {
        fetcher: &down,
        renderer: Some(&renderer),
    });
    let state = f.state("Links/Page title.md");
    assert_eq!(state["pdf"], FormatState::Done);
    assert_eq!(
        state["screenshot"],
        unavailable("screenshot is not available on this platform yet")
    );
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(text.contains("  - .archive/Page title.pdf\n"), "{text}");
    assert!(!text.contains(".png"), "{text}");
    assert!(!f.root.join("Links/.archive/Page title.png").exists());
}

#[test]
fn a_failed_snapshot_is_unavailable_with_its_reason_and_the_note_stays() {
    struct NoSnapshot;
    impl Renderer for NoSnapshot {
        fn render(&self, _: &str, formats: &[Format], _: bool) -> Rendered {
            let failed = || Err(RenderError::Failed("the snapshot is empty".into()));
            Rendered {
                files: formats.iter().map(|f| (*f, failed())).collect(),
                dom: None,
            }
        }
    }
    let f = fixture(r#"["screenshot"]"#);
    let note = f.save("https://example.com/a");
    let before = std::fs::read_to_string(&note).unwrap();
    f.queue.run_until_idle(&Worker {
        fetcher: &down,
        renderer: Some(&NoSnapshot),
    });
    assert_eq!(
        f.state("Links/Page title.md")["screenshot"],
        unavailable("the snapshot is empty")
    );
    assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
    assert!(!f.root.join("Links/.archive/Page title.png").exists());
}

#[test]
fn a_note_renamed_while_queued_gets_no_copy_under_the_old_name() {
    let f = fixture(r#"["html","screenshot"]"#);
    let note = f.save("https://example.com/a");
    let renamed = note.with_file_name("Renamed.md");
    std::fs::rename(&note, &renamed).unwrap();
    let renderer = FakeRenderer::new();
    f.queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: Some(&renderer),
    });
    assert!(renderer.calls.borrow().is_empty());
    assert!(!note.exists());
    assert!(!f.root.join("Links/.archive").exists());
    let text = std::fs::read_to_string(&renamed).unwrap();
    assert!(!text.contains("archive:"), "{text}");
    let state = f.state("Links/Page title.md");
    assert_eq!(state["html"], unavailable(MOVED));
    assert_eq!(state["screenshot"], unavailable(MOVED));
}

#[test]
fn a_note_renamed_during_the_render_gets_no_file_and_no_entry() {
    let f = fixture(r#"["screenshot"]"#);
    let note = f.save("https://example.com/a");
    let mut renderer = FakeRenderer::new();
    let (from, to) = (note.clone(), note.with_file_name("Renamed.md"));
    renderer.meanwhile = Box::new(move || std::fs::rename(&from, &to).unwrap());
    f.queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: Some(&renderer),
    });
    assert!(!f.root.join("Links/.archive/Page title.png").exists());
    assert_eq!(
        f.state("Links/Page title.md")["screenshot"],
        unavailable(MOVED)
    );
}

#[test]
fn a_queued_note_is_finished_after_a_restart() {
    let f = fixture(r#"["html"]"#);
    let note = f.save("https://example.com/a");
    // The app quits before the worker got to it.
    drop(f.queue);
    let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
    assert_eq!(queue.resume(), 1);
    queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: None,
    });
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(text.contains("  - .archive/Page title.html\n"), "{text}");
    assert!(f.root.join("Links/.archive/Page title.html").exists());
    assert_eq!(
        queue.states(&f.root)["Links/Page title.md"].formats["html"],
        FormatState::Done
    );
    // Nothing is left for the next start.
    let again = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
    assert_eq!(again.resume(), 0);
}

#[test]
fn resume_takes_the_oldest_note_first_and_skips_finished_ones() {
    let f = fixture(r#"["html"]"#);
    let a = f.save("https://example.com/a");
    let b_root = f.root.join("Links/B.md");
    std::fs::copy(&a, &b_root).unwrap();
    let text = std::fs::read_to_string(&b_root)
        .unwrap()
        .replace("https://example.com/a", "https://example.com/b");
    std::fs::write(&b_root, text).unwrap();
    f.queue.enqueue(Deferred {
        root: f.root.to_path_buf(),
        note: "Links/B.md".into(),
        url: "https://example.com/b".into(),
        formats: vec!["html".into()],
        html: None,
        reader: false,
    });
    drop(f.queue);
    let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
    assert_eq!(queue.resume(), 2);
    let order = RefCell::new(Vec::new());
    let fetcher = |u: &str| {
        order.borrow_mut().push(u.to_string());
        page(u)
    };
    queue.run_until_idle(&Worker {
        fetcher: &fetcher,
        renderer: None,
    });
    assert_eq!(
        order.borrow()[..2],
        ["https://example.com/a", "https://example.com/b"]
    );
}

#[test]
fn a_failed_fetch_after_a_restart_is_unavailable_and_not_retried() {
    let f = fixture(r#"["html"]"#);
    f.save("https://example.com/a");
    drop(f.queue);
    let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
    queue.resume();
    queue.run_until_idle(&Worker {
        fetcher: &down,
        renderer: None,
    });
    assert_eq!(
        queue.states(&f.root)["Links/Page title.md"].formats["html"],
        unavailable("network unreachable")
    );
    assert_eq!(queue.resume(), 0);
}

#[test]
fn without_a_renderer_screenshot_and_pdf_are_unavailable() {
    let f = fixture(r#"["pdf"]"#);
    f.save("https://example.com/a");
    f.queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: None,
    });
    assert_eq!(
        f.state("Links/Page title.md")["pdf"],
        unavailable("the pdf archive is made by the desktop app only")
    );
}

#[test]
fn a_failing_frontmatter_write_is_unavailable_and_takes_the_file_back() {
    let f = fixture(r#"["html"]"#);
    let note = f.save("https://example.com/a");
    let text = std::fs::read_to_string(&note)
        .unwrap()
        .replace("type: link\n", "type: link\narchive: by hand\n");
    std::fs::write(&note, &text).unwrap();
    f.queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: None,
    });
    assert_eq!(
        f.state("Links/Page title.md")["html"],
        unavailable("archive of the note is not a list")
    );
    assert_eq!(std::fs::read_to_string(&note).unwrap(), text);
    assert!(!f.root.join("Links/.archive/Page title.html").exists());
}

#[test]
fn only_archive_changes_and_an_edit_of_the_user_stays() {
    let f = fixture(r#"["html"]"#);
    let note = f.save("https://example.com/a");
    let text = std::fs::read_to_string(&note)
        .unwrap()
        .replace("status: unread", "status: read # by hand")
        .replace("## Notes\n", "## Notes\n\nMy own words.\n");
    std::fs::write(&note, &text).unwrap();
    f.queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: None,
    });
    let after = std::fs::read_to_string(&note).unwrap();
    assert!(after.contains("status: read # by hand"), "{after}");
    assert!(after.contains("My own words."), "{after}");
    let without = after.replace("archive:\n  - .archive/Page title.html\n", "");
    assert_eq!(without, text);
}

#[test]
fn the_states_are_kept_per_vault_in_the_app_data_directory() {
    let f = fixture(r#"["html"]"#);
    f.save("https://example.com/a");
    let path = state_path(&f.data, &f.root);
    assert!(path.ends_with(format!("vault/{}/link-archive.json", vault_hash(&f.root))));
    let json: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(
        json["notes"]["Links/Page title.md"],
        serde_json::json!({
            "url": "https://example.com/a",
            "queued": "2026-12-04T09:00:00+01:00",
            "formats": {"html": {"state": "queued"}},
        })
    );
}

#[test]
fn the_command_lists_the_formats_per_note() {
    let f = fixture(r#"["html"]"#);
    f.save("https://example.com/a");
    let states = archive_states(&f.queue, &f.root);
    assert_eq!(states.len(), 1);
    assert_eq!(states["Links/Page title.md"]["html"], FormatState::Queued);
}

#[test]
fn a_panic_of_the_worker_ends_as_unavailable() {
    struct Panics;
    impl Renderer for Panics {
        fn render(&self, _: &str, _: &[Format], _: bool) -> Rendered {
            panic!("webview gone")
        }
    }
    let f = fixture(r#"["screenshot"]"#);
    f.save("https://example.com/a");
    f.queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: Some(&Panics),
    });
    assert_eq!(
        f.state("Links/Page title.md")["screenshot"],
        unavailable("the archive worker failed")
    );
}
