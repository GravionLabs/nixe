use super::*;
use crate::test_dir::TestDir;

/// Answers every render with the same result.
#[cfg(debug_assertions)]
struct Fixed(Result<Vec<u8>, RenderError>);

#[cfg(debug_assertions)]
impl Renderer for Fixed {
    fn render(&self, _: &str, formats: &[Format], dom: bool) -> Rendered {
        let html = self.0.clone().map(|_| "<html></html>".to_string());
        Rendered {
            files: formats.iter().map(|f| (*f, self.0.clone())).collect(),
            dom: dom.then_some(html),
        }
    }
}

#[cfg(debug_assertions)]
#[test]
fn the_command_line_render_needs_the_url_and_the_folder() {
    let value = |v: &str| Some(std::ffi::OsString::from(v));
    let request = e2e::Request::new(value("http://127.0.0.1:1/"), value("out")).unwrap();
    assert_eq!(request.url, "http://127.0.0.1:1/");
    assert_eq!(request.out, std::path::PathBuf::from("out"));
    assert_eq!(e2e::Request::new(value("http://x/"), None), None);
    assert_eq!(e2e::Request::new(None, value("out")), None);
    assert_eq!(e2e::Request::new(value(""), value("out")), None);
    assert_eq!(e2e::Request::new(value("http://x/"), value("")), None);
}

#[cfg(debug_assertions)]
#[test]
fn the_command_line_render_writes_the_files_of_both_renders() {
    let dir = TestDir::new("nixe-render-e2e-");
    let out = dir.join("out");
    e2e::write(&Fixed(Ok(b"%PDF-x".to_vec())), "http://x/", &out).unwrap();
    for name in ["page", "page-2"] {
        for format in e2e::FORMATS {
            let file = out.join(format!("{name}.{}", format.extension()));
            assert_eq!(std::fs::read(file).unwrap(), b"%PDF-x");
        }
        let dom = std::fs::read_to_string(out.join(format!("{name}.html"))).unwrap();
        assert_eq!(dom, "<html></html>");
    }
    let failed = Fixed(Err(RenderError::Failed("no page".into())));
    let error = e2e::write(&failed, "http://x/", &dir.join("none")).unwrap_err();
    let first = e2e::FORMATS[0].name();
    assert_eq!(error, format!("{first}: no page"));
}

#[test]
fn the_settings_name_their_formats() {
    assert_eq!(Format::from_setting("screenshot"), Some(Format::Screenshot));
    assert_eq!(Format::from_setting("pdf"), Some(Format::Pdf));
    assert_eq!(Format::from_setting("html"), None);
    assert_eq!(Format::Screenshot.extension(), "png");
    assert_eq!(Format::Pdf.extension(), "pdf");
}

#[test]
fn the_snapshot_covers_the_page_up_to_its_limit() {
    assert_eq!(snapshot_height(3000.0), 3000.0);
    assert_eq!(snapshot_height(3000.2), 3001.0);
    assert_eq!(snapshot_height(120.0), VIEWPORT_HEIGHT);
    assert_eq!(snapshot_height(100_000.0), 16384.0);
}

/// The render window has no IPC: no capability file may name its label (#461).
#[test]
fn no_capability_reaches_the_render_windows() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut seen = 0;
    for entry in std::fs::read_dir(dir).unwrap() {
        let text = std::fs::read_to_string(entry.unwrap().path()).unwrap();
        let json: serde_json::Value = serde_json::from_str(&text).unwrap();
        seen += 1;
        assert!(json.get("webviews").is_none(), "{text}");
        for window in json["windows"].as_array().into_iter().flatten() {
            let pattern = window.as_str().unwrap();
            let label = format!("{WINDOW_PREFIX}-0");
            let hit = match pattern.strip_suffix('*') {
                Some(prefix) => label.starts_with(prefix),
                None => pattern == label,
            };
            assert!(!hit, "{pattern} reaches the render window");
        }
    }
    assert!(seen > 0);
}
