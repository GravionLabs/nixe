use super::*;

/// A page whose article is made by a script: the fetched HTML has none.
fn shell(_: &str) -> Result<Page, String> {
    Ok(Page {
        bytes:
            br#"<html><head><title>Shell</title></head><body><div id="app"></div></body></html>"#
                .to_vec(),
        content_type: Some("text/html".into()),
    })
}

const RENDERED: &str = r#"<html><head><title>Shell</title></head><body><div id="app"><article><h1>Made by a script</h1><p>This article was inserted by a script after the page loaded, with enough words to be readable.</p><p>A second paragraph keeps the reader text above the threshold of the extraction.</p></article></div></body></html>"#;

fn save_shell(f: &Fixture) -> PathBuf {
    let now = DateTime::parse_from_rfc3339("2026-12-04T09:00:00+01:00").unwrap();
    let request = ClipRequest {
        url: "https://example.com/spa".into(),
        ..ClipRequest::default()
    };
    let (saved, deferred) = save_link(&f.root, &f.data, request, &now, &shell).unwrap();
    f.queue.enqueue(deferred.unwrap());
    PathBuf::from(saved.path)
}

#[test]
fn a_page_without_reader_text_gets_it_from_the_rendered_page() {
    let f = fixture("[]");
    let note = save_shell(&f);
    assert!(!std::fs::read_to_string(&note)
        .unwrap()
        .contains("## Archive"));
    let mut renderer = FakeRenderer::new();
    renderer.dom = Some(RENDERED.into());
    f.queue.run_until_idle(&Worker {
        fetcher: &shell,
        renderer: Some(&renderer),
    });
    let text = std::fs::read_to_string(&note).unwrap();
    assert!(text.contains("## Archive\n\n"), "{text}");
    assert!(text.contains("inserted by a script"), "{text}");
    assert_eq!(renderer.calls.borrow().len(), 1);
}

#[test]
fn the_reader_text_is_written_only_while_the_archive_is_empty() {
    let f = fixture("[]");
    let note = save_shell(&f);
    let mut text = std::fs::read_to_string(&note).unwrap();
    text.push_str("\n## Archive\n\nWritten by hand.\n");
    std::fs::write(&note, &text).unwrap();
    let mut renderer = FakeRenderer::new();
    renderer.dom = Some(RENDERED.into());
    f.queue.run_until_idle(&Worker {
        fetcher: &shell,
        renderer: Some(&renderer),
    });
    assert_eq!(std::fs::read_to_string(&note).unwrap(), text);
}

#[test]
fn a_page_that_stays_empty_keeps_its_note() {
    let f = fixture("[]");
    let note = save_shell(&f);
    let before = std::fs::read_to_string(&note).unwrap();
    let mut renderer = FakeRenderer::new();
    renderer.dom = Some("<html><body></body></html>".into());
    f.queue.run_until_idle(&Worker {
        fetcher: &shell,
        renderer: Some(&renderer),
    });
    assert_eq!(std::fs::read_to_string(&note).unwrap(), before);
}
