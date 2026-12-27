use super::*;

const GONE: &str = "http status: 404";

fn gone(_: &str) -> Result<Page, String> {
    Err(GONE.into())
}

fn pdf(_: &str) -> Result<Page, String> {
    Ok(Page {
        bytes: b"%PDF new".to_vec(),
        content_type: Some("application/pdf".into()),
    })
}

const OLD_NOTE: &str = "Links/Old.md";

/// A saved link with the given `archive` files, each with the text `old`, and the body.
fn old_note(f: &Fixture, archive: &[&str], body: &str) -> PathBuf {
    let dir = f.root.join("Links/.archive");
    std::fs::create_dir_all(&dir).unwrap();
    let mut text = String::from("---\ntype: link\nurl: https://example.com/a\n");
    if !archive.is_empty() {
        text.push_str("archive:\n");
    }
    for name in archive {
        std::fs::write(dir.join(name), "old").unwrap();
        text.push_str(&format!("  - .archive/{name}\n"));
    }
    text.push_str(&format!("---\n\n{body}"));
    let path = f.root.join(OLD_NOTE);
    std::fs::write(&path, text).unwrap();
    path
}

fn copy(f: &Fixture, name: &str) -> String {
    std::fs::read_to_string(f.root.join("Links/.archive").join(name)).unwrap()
}

/// The names in `.archive/`, sorted: also shows a temp file that stayed.
fn copies(f: &Fixture) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(f.root.join("Links/.archive"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

fn again(f: &Fixture, fetcher: Fetcher, renderer: &dyn Renderer) -> Vec<String> {
    let formats = f.queue.again(&f.root, OLD_NOTE).unwrap();
    f.queue.run_until_idle(&Worker {
        fetcher,
        renderer: Some(renderer),
    });
    formats
}

#[test]
fn again_of_a_page_that_is_gone_keeps_every_copy_and_the_reader_text() {
    let f = fixture(r#"["html","screenshot","pdf"]"#);
    let body = "## Notes\n\nMine.\n\n## Archive\n\nThe old text.\n";
    let note = old_note(&f, &["Old.html", "Old.png"], body);
    let before = std::fs::read_to_string(&note).unwrap();
    let renderer = FakeRenderer::new();
    assert_eq!(again(&f, &gone, &renderer), ["html", "screenshot", "pdf"]);
    assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
    assert_eq!(copy(&f, "Old.html"), "old");
    assert_eq!(copy(&f, "Old.png"), "old");
    assert_eq!(copies(&f), ["Old.html", "Old.png"]);
    // The webview would have made a screenshot of the error page.
    assert!(renderer.calls.borrow().is_empty());
    let state = f.state(OLD_NOTE);
    assert_eq!(state["html"], FormatState::Done);
    assert_eq!(state["screenshot"], FormatState::Done);
    assert_eq!(state["pdf"], unavailable(GONE));
}

#[test]
fn again_after_a_restart_keeps_the_copies_of_a_page_that_is_gone() {
    let f = fixture(r#"["screenshot"]"#);
    old_note(&f, &["Old.png"], "## Archive\n\nText.\n");
    f.queue.again(&f.root, OLD_NOTE).unwrap();
    let queue = Queue::new(f.data.clone(), clock(), Box::new(|_| {}));
    assert_eq!(queue.resume(), 1);
    queue.run_until_idle(&Worker {
        fetcher: &gone,
        renderer: Some(&FakeRenderer::new()),
    });
    assert_eq!(copy(&f, "Old.png"), "old");
    assert_eq!(f.state(OLD_NOTE)["screenshot"], FormatState::Done);
}

#[test]
fn again_makes_the_copies_and_the_reader_text_of_a_link_without_them() {
    let f = fixture(r#"["html","screenshot"]"#);
    let note = old_note(&f, &[], "## Notes\n\nMine.\n");
    let highlight = f.root.join(".nixe/highlights/h1.md");
    std::fs::create_dir_all(highlight.parent().unwrap()).unwrap();
    std::fs::write(&highlight, "highlight").unwrap();
    let formats = again(&f, &page, &FakeRenderer::new());
    assert_eq!(formats, ["html", "screenshot", "reader"]);
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(
        text.contains("archive:\n  - .archive/Old.html\n  - .archive/Old.png\n"),
        "{text}"
    );
    assert!(
        text.contains("## Notes\n\nMine.\n\n## Archive\n\nHello there"),
        "{text}"
    );
    assert!(copy(&f, "Old.html").contains("Hello there"));
    assert_eq!(copy(&f, "Old.png"), "screenshot");
    assert!(f.state(OLD_NOTE).values().all(|s| *s == FormatState::Done));
    assert_eq!(std::fs::read_to_string(&highlight).unwrap(), "highlight");
}

#[test]
fn again_replaces_the_copies_and_leaves_the_note_as_it_is() {
    let f = fixture(r#"["html","screenshot"]"#);
    let body = "## Notes\n\nMine.\n\n## Archive\n\nThe old text.\n";
    // The HTML copy still has an older name of the note.
    let note = old_note(&f, &["Before.html", "Old.file.png", "Old.png"], body);
    let before = std::fs::read_to_string(&note).unwrap();
    let renderer = FakeRenderer::new();
    f.queue.again(&f.root, OLD_NOTE).unwrap();
    // Not a file link for this test: the job holds its page.
    f.queue.jobs.lock().unwrap()[0].html = Some(PAGE.into());
    f.queue.run_until_idle(&Worker {
        fetcher: &down,
        renderer: Some(&renderer),
    });
    assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
    assert!(copy(&f, "Before.html").contains("Hello there"));
    assert_eq!(copy(&f, "Old.png"), "screenshot");
    assert_eq!(copy(&f, "Old.file.png"), "old");
    assert_eq!(copies(&f), ["Before.html", "Old.file.png", "Old.png"]);
}

#[test]
fn again_with_a_format_that_fails_keeps_its_old_copy() {
    let f = fixture(r#"["screenshot","pdf"]"#);
    old_note(&f, &["Old.png", "Old.pdf"], "## Archive\n\nText.\n");
    let mut renderer = FakeRenderer::new();
    renderer.unsupported = vec![Format::Pdf];
    again(&f, &page, &renderer);
    assert_eq!(copy(&f, "Old.png"), "screenshot");
    assert_eq!(copy(&f, "Old.pdf"), "old");
    assert_eq!(f.state(OLD_NOTE)["pdf"], FormatState::Done);
}

#[test]
fn again_never_writes_over_the_copy_of_another_note() {
    let f = fixture(r#"["html"]"#);
    let note = old_note(&f, &[], "## Archive\n\nText.\n");
    // `Other.md` was called `Old.md` when it was clipped.
    std::fs::write(f.root.join("Links/.archive/Old.html"), "of another").unwrap();
    again(&f, &page, &FakeRenderer::new());
    assert_eq!(copy(&f, "Old.html"), "of another");
    assert!(copy(&f, "Old 2.html").contains("Hello there"));
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(text.contains("  - .archive/Old 2.html\n"), "{text}");
}

#[test]
fn again_leaves_a_copy_under_a_name_that_another_note_took() {
    let f = fixture(r#"["html"]"#);
    let note = old_note(&f, &["Before.html"], "## Archive\n\nText.\n");
    std::fs::write(f.root.join("Links/Before.md"), "").unwrap();
    again(&f, &page, &FakeRenderer::new());
    assert_eq!(copy(&f, "Before.html"), "old");
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(text.contains("archive:\n  - .archive/Old.html\n"), "{text}");
    assert!(!text.contains("Before.html"), "{text}");
}

#[test]
fn again_of_a_pdf_link_keeps_the_file_and_makes_no_print_of_it() {
    let f = fixture(r#"["html","pdf"]"#);
    let body = "## Notes\n\n## Archive\n\n\n";
    let note = old_note(&f, &["Old.pdf"], body);
    let before = std::fs::read_to_string(&note).unwrap();
    let renderer = FakeRenderer::new();
    again(&f, &pdf, &renderer);
    assert_eq!(copy(&f, "Old.pdf"), "%PDF new");
    assert!(f.state(OLD_NOTE).is_empty());
    // A sign-in page under the address of the file.
    again(&f, &page, &renderer);
    assert_eq!(copy(&f, "Old.pdf"), "%PDF new");
    assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
    assert_eq!(f.state(OLD_NOTE)["html"], unavailable(WAS_FILE));
    assert!(renderer.calls.borrow().is_empty());
}

#[test]
fn again_never_prints_over_a_clipped_pdf_whose_note_has_text() {
    let f = fixture(r#"["html","screenshot","pdf"]"#);
    let body = "## Notes\n\n## Archive\n\n## Thoughts\n\nMine.\n";
    let note = old_note(&f, &["Old.pdf"], body);
    let before = std::fs::read_to_string(&note).unwrap();
    let renderer = FakeRenderer::new();
    // Twice: the first attempt must not make the note look like a page.
    for _ in 0..2 {
        again(&f, &page, &renderer);
        assert_eq!(copy(&f, "Old.pdf"), "old");
        assert_eq!(copies(&f), ["Old.pdf"]);
        assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
    }
    assert!(renderer.calls.borrow().is_empty());
    assert_eq!(f.state(OLD_NOTE)["html"], unavailable(WAS_FILE));
}

#[test]
fn again_of_a_page_with_a_print_and_a_cleared_archive_makes_everything() {
    for other in ["Old.html", "Old.png"] {
        let f = fixture(r#"["html","pdf"]"#);
        let note = old_note(&f, &[other, "Old.pdf"], "## Notes\n\n## Archive\n");
        let formats = again(&f, &page, &FakeRenderer::new());
        assert_eq!(formats, ["html", "pdf", "reader"]);
        assert_eq!(copy(&f, "Old.pdf"), "pdf");
        assert!(copy(&f, "Old.html").contains("Hello there"));
        let text = std::fs::read_to_string(&note).unwrap();
        assert!(text.contains("## Archive\n\nHello there"), "{text}");
        assert!(f.state(OLD_NOTE).values().all(|s| *s == FormatState::Done));
    }
}

#[test]
fn again_knows_the_only_pdf_as_a_print_of_the_queue() {
    let f = fixture(r#"["pdf"]"#);
    let note = old_note(&f, &[], "## Notes\n\n## Archive\n\nText.\n");
    let renderer = FakeRenderer::new();
    again(&f, &page, &renderer);
    let text = std::fs::read_to_string(&note).unwrap();
    // The user clears the reader text; the note gets it again beside a new print.
    std::fs::write(&note, text.replace("Text.\n", "")).unwrap();
    assert_eq!(again(&f, &page, &renderer), ["pdf", "reader"]);
    assert_eq!(renderer.calls.borrow().len(), 2);
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(text.contains("## Archive\n\nHello there"), "{text}");
    // Another PDF under the same name is not the print.
    std::fs::write(f.root.join("Links/.archive/Old.pdf"), "by hand").unwrap();
    again(&f, &page, &renderer);
    assert_eq!(copy(&f, "Old.pdf"), "by hand");
    assert_eq!(renderer.calls.borrow().len(), 2);
}

#[test]
fn again_of_a_page_whose_address_is_a_pdf_now_keeps_the_print() {
    let f = fixture(r#"["html","pdf"]"#);
    old_note(&f, &["Old.html", "Old.pdf"], "## Archive\n\nText.\n");
    again(&f, &pdf, &FakeRenderer::new());
    assert_eq!(copy(&f, "Old.html"), "old");
    assert_eq!(copy(&f, "Old.pdf"), "old");
}

#[test]
fn again_with_a_page_without_text_leaves_the_note() {
    let f = fixture("[]");
    let note = old_note(&f, &[], "## Notes\n\n## Archive\n");
    let before = std::fs::read_to_string(&note).unwrap();
    let empty = |_: &str| {
        Ok(Page {
            bytes: b"<html><body></body></html>".to_vec(),
            content_type: Some("text/html".into()),
        })
    };
    assert_eq!(again(&f, &empty, &FakeRenderer::new()), ["reader"]);
    assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
    assert!(matches!(
        f.state(OLD_NOTE)["reader"],
        FormatState::Unavailable { .. }
    ));
}

#[test]
fn again_does_not_replace_reader_text_written_while_queued() {
    let f = fixture("[]");
    let note = old_note(&f, &[], "## Notes\n");
    f.queue.again(&f.root, OLD_NOTE).unwrap();
    let text = std::fs::read_to_string(&note).unwrap() + "\n## Archive\n\nBy hand.\n";
    std::fs::write(&note, &text).unwrap();
    f.queue.run_until_idle(&Worker {
        fetcher: &page,
        renderer: None,
    });
    assert_eq!(std::fs::read_to_string(&note).unwrap(), text);
    assert_eq!(f.state(OLD_NOTE)["reader"], FormatState::Done);
}

#[test]
fn again_queues_nothing_without_work_and_refuses_what_is_no_link() {
    let f = fixture("[]");
    let note = old_note(&f, &[], "## Archive\n\nText.\n");
    assert_eq!(f.queue.again(&f.root, OLD_NOTE), Ok(Vec::new()));
    assert!(f.queue.states(&f.root).is_empty());
    assert!(f.queue.again(&f.root, "../Old.md").is_err());
    assert!(f.queue.again(&f.root, "Links/None.md").is_err());
    std::fs::write(&note, "---\nurl: file:///etc/passwd\n---\n").unwrap();
    assert_eq!(
        f.queue.again(&f.root, OLD_NOTE),
        Err("Links/Old.md has no web address".into())
    );
}
