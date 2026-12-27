use super::*;
use crate::links::render::{Format, RenderError, Renderer};

/// The assets of `fixtures/web/archive.html`.
fn assets(url: &str) -> Result<Page, String> {
    let (name, mime) = match url {
        "https://example.com/img/pic.png" | "https://example.com/img/bg.png" => {
            ("archive-pixel.png", "image/png")
        }
        "https://example.com/static/site.css" => ("archive.css", "text/css"),
        _ => return Err(format!("{url}: 404")),
    };
    Ok(Page {
        bytes: fixture(name),
        content_type: Some(mime.into()),
    })
}

fn clip_archive(name: &str, config: Option<&str>, git: bool) -> (TestDir, ClipResult) {
    let root = tmp(name);
    if git {
        git2::Repository::init(&root).unwrap();
    }
    if let Some(config) = config {
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        std::fs::write(root.join(".nixe/config.json"), config).unwrap();
    }
    let mut req = request("https://example.com/a");
    req.source = Source::Given(String::from_utf8(fixture("archive.html")).unwrap());
    let r = clip_now(&root, req, &at(), &assets).unwrap();
    (root, r)
}

#[test]
fn without_the_setting_no_archive_is_written() {
    for config in [None, Some(r#"{"links":{"archive":[]}}"#)] {
        let (root, r) = clip_archive("archive-off", config, true);
        assert!(!root.join("Links/.archive").exists());
        assert!(!root.join(".gitignore").exists());
        let text = std::fs::read_to_string(&r.path).unwrap();
        assert!(!text.contains("archive:"), "{text}");
    }
}

#[test]
fn the_html_setting_writes_one_file_and_names_it_in_the_note() {
    let (root, r) = clip_archive(
        "archive-html",
        Some(r#"{"links":{"archive":["html"]}}"#),
        true,
    );
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    assert_eq!(r.path, root.join("Links/Archive Page.md"));
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(
        text.contains("\narchive:\n  - .archive/Archive Page.html\n---\n"),
        "{text}"
    );
    let file = std::fs::read_to_string(root.join("Links/.archive/Archive Page.html")).unwrap();
    assert!(file.contains("<img src=\"data:image/png;base64,"), "{file}");
    assert!(file.contains("<style>body { background: url(\"data:image/png"));
    assert!(!file.contains("<script"));
    // The folder is ignored by Git and the file with it; nothing else is touched.
    assert_eq!(
        std::fs::read_to_string(root.join(".gitignore")).unwrap(),
        "# Nixe\nLinks/.archive/\n"
    );
    assert!(git2::Repository::open(&root)
        .unwrap()
        .is_path_ignored("Links/.archive/Archive Page.html")
        .unwrap());
    // The frontmatter is still valid YAML.
    let (fm, _) = text[4..].split_once("\n---\n").unwrap();
    let yaml: serde_yaml_ng::Value = serde_yaml_ng::from_str(fm).unwrap();
    assert_eq!(yaml["archive"][0], ".archive/Archive Page.html");
}

fn served(content_type: &'static str, bytes: Vec<u8>) -> impl Fn(&str) -> Result<Page, String> {
    move |_| {
        Ok(Page {
            bytes: bytes.clone(),
            content_type: Some(content_type.into()),
        })
    }
}

#[test]
fn a_pdf_link_keeps_the_file_without_the_archive_setting() {
    let root = tmp("file-pdf");
    git2::Repository::init(&root).unwrap();
    let bytes = b"%PDF-1.4 test".to_vec();
    let fetcher = served("application/pdf", bytes.clone());
    let r = clip_now(
        &root,
        request("https://example.com/files/Annual%20Report.pdf?dl=1"),
        &at(),
        &fetcher,
    )
    .unwrap();
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    assert_eq!(r.path, root.join("Links/Annual Report.md"));
    assert_eq!(
        std::fs::read(root.join("Links/.archive/Annual Report.pdf")).unwrap(),
        bytes
    );
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(
        text.contains("\narchive:\n  - .archive/Annual Report.pdf\n"),
        "{text}"
    );
    assert!(text.contains("site: example.com"), "{text}");
    assert!(text.contains("## Archive"), "{text}");
    // No reader text: nothing but the empty heading follows it.
    assert!(text.trim_end().ends_with("## Archive"), "{text}");
    assert_eq!(
        std::fs::read_to_string(root.join(".gitignore")).unwrap(),
        "# Nixe\nLinks/.archive/\n"
    );
}

#[test]
fn a_png_link_keeps_the_file_as_file_png() {
    let root = tmp("file-png");
    let fetcher = served("image/png; charset=binary", fixture("archive-pixel.png"));
    let r = clip_now(
        &root,
        request("https://example.com/img/sunset.png"),
        &at(),
        &fetcher,
    )
    .unwrap();
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    assert_eq!(r.path, root.join("Links/sunset.md"));
    assert_eq!(
        std::fs::read(root.join("Links/.archive/sunset.file.png")).unwrap(),
        fixture("archive-pixel.png")
    );
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(
        text.contains("\narchive:\n  - .archive/sunset.file.png\n"),
        "{text}"
    );
}

#[test]
fn a_file_over_the_limit_gives_a_note_without_archive_and_a_warning() {
    let root = tmp("file-large");
    let big = vec![0u8; usize::try_from(fetch::MAX_FILE_BYTES).unwrap() + 1];
    let fetcher = served("application/pdf", big);
    let r = clip_now(
        &root,
        request("https://example.com/big.pdf"),
        &at(),
        &fetcher,
    )
    .unwrap();
    assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
    assert!(r.warnings[0].contains("25 MiB"), "{:?}", r.warnings);
    assert!(!root.join("Links/.archive").exists());
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(!text.contains("archive:"), "{text}");
    assert!(text.contains("title: big"), "{text}");
}

#[test]
fn the_gitignore_is_appended_to_and_not_rewritten() {
    let root = tmp("archive-gitignore");
    std::fs::write(root.join(".gitignore"), "build/\n").unwrap();
    std::fs::create_dir_all(root.join(".nixe")).unwrap();
    std::fs::write(
        root.join(".nixe/config.json"),
        r#"{"links":{"archive":["html"]},"folders":{"links":"Reading"}}"#,
    )
    .unwrap();
    for url in ["https://example.com/a", "https://example.com/b"] {
        let mut req = request(url);
        req.source = Source::Given(String::from_utf8(fixture("archive.html")).unwrap());
        clip_now(&root, req, &at(), &assets).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(root.join(".gitignore")).unwrap(),
        "build/\n\n# Nixe\nReading/.archive/\n"
    );
    assert!(root.join("Reading/.archive/Archive Page.html").is_file());
    assert!(root.join("Reading/.archive/Archive Page 2.html").is_file());
}

/// Answers the render with fixed results and counts the calls.
struct Fake {
    results: Vec<(Format, Result<Vec<u8>, RenderError>)>,
    calls: std::cell::Cell<usize>,
}

impl Renderer for Fake {
    fn render(&self, _: &str, formats: &[Format], _: bool) -> crate::links::render::Rendered {
        self.calls.set(self.calls.get() + 1);
        assert!(!formats.is_empty());
        crate::links::render::Rendered {
            files: self.results.clone(),
            dom: None,
        }
    }
}

fn clip_rendered_with(
    name: &str,
    config: &str,
    renderer: Option<&dyn Renderer>,
) -> (TestDir, ClipResult) {
    let root = tmp(name);
    std::fs::create_dir_all(root.join(".nixe")).unwrap();
    std::fs::write(root.join(".nixe/config.json"), config).unwrap();
    let mut req = request("https://example.com/a");
    req.source = Source::Given(String::from_utf8(fixture("archive.html")).unwrap());
    let r = clip_with(
        &root,
        &mut KnownUrls::load(&root, &data(&root)),
        req,
        &at(),
        &assets,
        renderer,
    )
    .unwrap();
    (root, r)
}

#[test]
fn the_renders_are_written_next_to_the_note_and_named_in_it() {
    let fake = Fake {
        results: vec![
            (Format::Screenshot, Ok(b"png".to_vec())),
            (Format::Pdf, Ok(b"pdf".to_vec())),
        ],
        calls: Default::default(),
    };
    let (root, r) = clip_rendered_with(
        "render-both",
        r#"{"links":{"archive":["html","screenshot","pdf"]}}"#,
        Some(&fake),
    );
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    assert_eq!(fake.calls.get(), 1);
    assert_eq!(
        std::fs::read(root.join("Links/.archive/Archive Page.png")).unwrap(),
        b"png"
    );
    assert_eq!(
        std::fs::read(root.join("Links/.archive/Archive Page.pdf")).unwrap(),
        b"pdf"
    );
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(
        text.contains(
            "\narchive:\n  - .archive/Archive Page.html\n  - .archive/Archive Page.png\n  - .archive/Archive Page.pdf\n---\n"
        ),
        "{text}"
    );
}

#[test]
fn a_format_the_platform_cannot_make_is_skipped_and_the_clip_succeeds() {
    let fake = Fake {
        results: vec![
            (Format::Screenshot, Ok(b"png".to_vec())),
            (
                Format::Pdf,
                Err(RenderError::Unsupported("pdf is not available".into())),
            ),
        ],
        calls: Default::default(),
    };
    let (root, r) = clip_rendered_with(
        "render-partial",
        r#"{"links":{"archive":["screenshot","pdf"]}}"#,
        Some(&fake),
    );
    assert!(r.created);
    assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
    assert!(r.warnings[0].contains("pdf is not available"));
    assert!(root.join("Links/.archive/Archive Page.png").is_file());
    assert!(!root.join("Links/.archive/Archive Page.pdf").exists());
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(
        text.contains("  - .archive/Archive Page.png\n---\n"),
        "{text}"
    );
    assert!(!text.contains(".pdf"), "{text}");
}

#[test]
fn a_page_that_does_not_render_is_saved_without_files() {
    let fake = Fake {
        results: vec![(
            Format::Screenshot,
            Err(RenderError::Failed("timed out".into())),
        )],
        calls: Default::default(),
    };
    let (root, r) = clip_rendered_with(
        "render-failed",
        r#"{"links":{"archive":["screenshot"]}}"#,
        Some(&fake),
    );
    assert!(r.created);
    assert!(r.warnings[0].contains("timed out"), "{:?}", r.warnings);
    assert!(!std::fs::read_to_string(&r.path)
        .unwrap()
        .contains("archive:"));
    assert!(!root.join("Links/.archive/Archive Page.png").exists());
}

#[test]
fn without_a_renderer_the_cli_skips_the_renders_with_a_note() {
    let (root, r) = clip_rendered_with(
        "render-cli",
        r#"{"links":{"archive":["html","screenshot","pdf"]}}"#,
        None,
    );
    assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
    assert!(
        r.warnings[0].contains("screenshot and pdf archive is made by the desktop app only"),
        "{:?}",
        r.warnings
    );
    assert!(root.join("Links/.archive/Archive Page.html").is_file());
    assert!(!root.join("Links/.archive/Archive Page.png").exists());
}

#[test]
fn the_html_setting_alone_never_calls_the_renderer() {
    let fake = Fake {
        results: vec![],
        calls: Default::default(),
    };
    let (_root, r) = clip_rendered_with(
        "render-html-only",
        r#"{"links":{"archive":["html"]}}"#,
        Some(&fake),
    );
    assert!(r.warnings.is_empty());
    assert_eq!(fake.calls.get(), 0);
}

#[test]
fn an_archive_that_cannot_be_written_is_a_warning_and_the_note_is_saved() {
    let root = tmp("archive-blocked");
    std::fs::create_dir_all(root.join(".nixe")).unwrap();
    std::fs::write(
        root.join(".nixe/config.json"),
        r#"{"links":{"archive":["html"]}}"#,
    )
    .unwrap();
    // A file where the folder should be.
    std::fs::create_dir_all(root.join("Links")).unwrap();
    std::fs::write(root.join("Links/.archive"), "").unwrap();
    let mut req = request("https://example.com/a");
    req.source = Source::Given("<title>Blocked</title>".into());
    let r = clip_now(&root, req, &at(), &no_network).unwrap();
    assert!(r.created);
    assert!(
        r.warnings
            .iter()
            .any(|w| w.contains("saved without the HTML archive")),
        "{:?}",
        r.warnings
    );
    assert!(!std::fs::read_to_string(&r.path)
        .unwrap()
        .contains("archive:"));
}

#[test]
fn archive_page_makes_copies_only_of_a_page() {
    let root = tmp("archive-stage");
    std::fs::create_dir_all(root.join(".nixe")).unwrap();
    std::fs::write(
        root.join(".nixe/config.json"),
        r#"{"links":{"archive":["html"]}}"#,
    )
    .unwrap();
    let root = dunce::canonicalize(&root).unwrap();
    let req = request("https://example.com/a");
    let mut d = draft(&req, None, Sourced::default());
    d.path = root.join("Links/A.md");
    let mut warnings = Vec::new();
    for sourced in [
        Sourced::default(),
        Sourced {
            html: Some(String::new()),
            ..Sourced::default()
        },
        Sourced {
            fetch_error: Some("down".into()),
            ..Sourced::default()
        },
    ] {
        assert!(archive_page(&root, &d, &sourced, &no_network, None, &mut warnings).is_empty());
    }
    assert!(!root.join("Links/.archive").exists());
    let page = Sourced {
        html: Some(String::from_utf8(fixture("archive.html")).unwrap()),
        ..Sourced::default()
    };
    assert_eq!(
        archive_page(&root, &d, &page, &assets, None, &mut warnings),
        [".archive/A.html"]
    );
    assert!(warnings.is_empty(), "{warnings:?}");
}
