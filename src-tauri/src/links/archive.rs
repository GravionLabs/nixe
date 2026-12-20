//! The optional HTML archive of a link note (#505): the page as one self-contained file in
//! `<links folder>/.archive/`, images and style sheets inlined as data URIs. Scripts are dropped,
//! so the file shows the page as it was saved and runs nothing (no scripts, event handlers, `javascript:` addresses, frames). The folder is not synced by Git
//! (see `crate::git::gitignore_ensure`).
//!
//! The page is parsed as HTML, cleaned as a tree and written out again: no byte of the source is
//! copied as it is. A Content Security Policy at the top of the file forbids scripts too.

use base64::Engine;
use dom_query::{Document, NodeData, NodeRef};

use super::fetch::{Fetcher, Page};
use super::url::resolve;

pub use super::ARCHIVE_DIR;
/// The setting value of `links.archive` that asks for the HTML copy.
pub const HTML: &str = "html";
/// An archive file is never larger than this; a page that needs more is saved without it.
pub const MAX_ARCHIVE_BYTES: usize = 10 * 1024 * 1024;
/// A single asset above this size stays a link to its address.
pub const MAX_ASSET_BYTES: usize = 2 * 1024 * 1024;
/// The first element of the file: nothing runs, also if the cleaning missed something.
const HEAD: &str = "<meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'\">";
/// Elements that are removed with their content: they run or load something, or (`noscript`,
/// `noembed`, `noframes`, `plaintext`) a browser may read their text differently than the parser.
const REMOVED: &[&str] = &[
    "script",
    "noscript",
    "iframe",
    "object",
    "embed",
    "applet",
    "frame",
    "frameset",
    "noembed",
    "noframes",
    "plaintext",
];

struct Inliner<'a> {
    fetcher: Fetcher<'a>,
    /// What the data URIs may still add to the file.
    budget: usize,
}

impl Inliner<'_> {
    /// The bytes of `url`, when they are small enough for the rest of the budget.
    fn load(&mut self, url: &str) -> Option<Page> {
        let page = (self.fetcher)(url).ok()?;
        // base64 grows the bytes by a third.
        let encoded = page.bytes.len().div_ceil(3) * 4;
        if page.bytes.len() > MAX_ASSET_BYTES || encoded > self.budget {
            return None;
        }
        self.budget -= encoded;
        Some(page)
    }

    /// `reference` of the page `base` as a `data:` URI; `None` leaves the reference as it is.
    fn data_uri(&mut self, base: &str, reference: &str) -> Option<String> {
        let url = resolve(base, reference)?;
        let page = self.load(&url)?;
        let mime = mime_of(&url, page.content_type.as_deref());
        let data = base64::engine::general_purpose::STANDARD.encode(&page.bytes);
        Some(format!("data:{mime};base64,{data}"))
    }

    /// The style sheet at `url`, its `url(…)` references inlined.
    fn stylesheet(&mut self, url: &str) -> Option<String> {
        let page = self.load(url)?;
        let css = super::fetch::decode(&page.bytes, page.content_type.as_deref());
        Some(self.css(&css, url))
    }

    /// `css` with every `url(…)` that leads to a file replaced by a data URI.
    fn css(&mut self, css: &str, base: &str) -> String {
        let mut out = String::with_capacity(css.len());
        let lower = css.to_ascii_lowercase();
        let mut rest = css;
        let mut rest_lower = lower.as_str();
        while let Some(at) = rest_lower.find("url(") {
            out.push_str(&rest[..at + 4]);
            let after = &rest[at + 4..];
            let Some(close) = after.find(')') else {
                rest = after;
                break;
            };
            let raw = &after[..close];
            let reference = raw.trim().trim_matches(['"', '\'']);
            match self.data_uri(base, reference) {
                Some(uri) => out.push_str(&format!("\"{uri}\"")),
                None => out.push_str(raw),
            }
            out.push(')');
            rest = &after[close + 1..];
            rest_lower = &rest_lower[rest_lower.len() - rest.len()..];
        }
        out.push_str(rest);
        out
    }
}

/// The MIME type of an asset: the header when it is one, else the file extension.
fn mime_of(url: &str, content_type: Option<&str>) -> String {
    if let Some(mime) = content_type
        .and_then(|c| c.split(';').next())
        .map(|m| m.trim().to_ascii_lowercase())
        .filter(|m| m.contains('/') && m != "text/html" && m != "application/octet-stream")
    {
        return mime;
    }
    let path = url.split(['?', '#']).next().unwrap_or_default();
    let ext = path
        .rsplit_once('.')
        .map_or("", |(_, e)| e)
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "css" => "text/css",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
    .to_string()
}

/// `css` as the text of a `<style>` element: no `<` of it can start or end a tag (`\3C ` is the
/// CSS escape of `<`, so strings and addresses keep their value).
fn style_text(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut chars = css.chars().peekable();
    while let Some(c) = chars.next() {
        let tag = c == '<'
            && chars
                .peek()
                .is_some_and(|n| n.is_ascii_alphabetic() || matches!(n, '/' | '!' | '?'));
        if tag {
            out.push_str("\\3C ");
        } else {
            out.push(c);
        }
    }
    out
}

/// An event handler, a frame source or an address that runs a script.
fn is_active(key: &str, value: &str) -> bool {
    let v: String = value
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .collect::<String>()
        .to_ascii_lowercase();
    let key = key.to_ascii_lowercase();
    key.starts_with("on")
        || key == "srcdoc"
        || v.starts_with("javascript:")
        || v.starts_with("vbscript:")
}

impl Inliner<'_> {
    /// Removes what runs and inlines the assets of everything below `root`. A stack and not
    /// recursion: a page may nest deeper than the thread's stack holds.
    fn clean(&mut self, root: NodeRef, page_url: &str) {
        let mut open = vec![root];
        while let Some(node) = open.pop() {
            if node.is_comment() {
                node.remove_from_parent();
                continue;
            }
            let mut contents = None;
            if node.is_element() {
                contents = self.element(&node, page_url);
                // Removed, or a style whose text is final.
                if node.parent().is_none() || node.has_name("style") {
                    continue;
                }
            }
            // Reversed: the assets are fetched, and use the budget, in the order of the page.
            open.extend(node.children().into_iter().rev());
            open.extend(contents);
        }
    }

    /// Cleans `node` itself; returns the contents of a `template`, which are not its children.
    fn element<'a>(&mut self, node: &NodeRef<'a>, page_url: &str) -> Option<NodeRef<'a>> {
        let name = node
            .node_name()
            .map(|n| n.to_ascii_lowercase())
            .unwrap_or_default();
        // The charset is ours (`HEAD`); every `http-equiv` acts on the file.
        let meta = name == "meta" && (node.has_attr("http-equiv") || node.has_attr("charset"));
        if REMOVED.contains(&name.as_str()) || meta {
            node.remove_from_parent();
            return None;
        }
        // By the attribute itself: `href` and `xlink:href` share their local name.
        node.update(|n| {
            if let NodeData::Element(e) = &mut n.data {
                e.attrs.retain(|a| !is_active(&a.name.local, &a.value));
            }
        });
        if let Some(style) = node.attr("style").filter(|s| s.contains("url(")) {
            let css = self.css(&style, page_url);
            node.set_attr("style", &css);
        }
        match name.as_str() {
            "style" => {
                let css = self.css(&node.text(), page_url);
                node.set_text(style_text(&css));
            }
            "img" => self.image(node, page_url),
            "link" => self.sheet(node, page_url),
            "template" => {
                let contents = node.element_ref().and_then(|e| e.template_contents);
                return contents.and_then(|id| node.tree.get(&id));
            }
            _ => {}
        }
        None
    }

    fn image(&mut self, node: &NodeRef, page_url: &str) {
        let Some(src) = node.attr("src") else {
            return;
        };
        if let Some(uri) = self.data_uri(page_url, &src) {
            node.set_attr("src", &uri);
            // The candidates of `srcset` would load from the network.
            node.remove_attr("srcset");
        } else if let Some(url) = resolve(page_url, &src) {
            node.set_attr("src", &url);
        }
    }

    /// Turns a style sheet `<link>` into a `<style>` with its content, when it can be fetched.
    fn sheet(&mut self, node: &NodeRef, page_url: &str) {
        let has_token = |wanted: &str| {
            node.attr("rel")
                .is_some_and(|r| r.split_whitespace().any(|t| t.eq_ignore_ascii_case(wanted)))
        };
        if !has_token("stylesheet") || has_token("alternate") {
            return;
        }
        let Some(css) = node
            .attr("href")
            .and_then(|href| resolve(page_url, &href))
            .and_then(|url| self.stylesheet(&url))
        else {
            return;
        };
        let media = node.attr("media");
        node.remove_all_attrs();
        node.rename("style");
        if let Some(media) = media {
            node.set_attr("media", &media);
        }
        node.set_text(style_text(&css));
    }
}

/// The page as one file: `<img>` and `<link rel=stylesheet>` inlined, `url(…)` of the style
/// sheets and of `style` attributes and elements inlined, everything that runs removed. An asset
/// that cannot be fetched or does not fit the budget keeps its absolute address. `Err` when the
/// page or the file is larger than [`MAX_ARCHIVE_BYTES`].
pub fn inline_page(html: &str, page_url: &str, fetcher: Fetcher) -> Result<String, String> {
    let too_large = || {
        format!(
            "the page is larger than {} MiB",
            MAX_ARCHIVE_BYTES / (1024 * 1024)
        )
    };
    if html.len() > MAX_ARCHIVE_BYTES {
        return Err(too_large());
    }
    let mut inl = Inliner {
        fetcher,
        budget: MAX_ARCHIVE_BYTES - html.len(),
    };
    let document = Document::from(html);
    inl.clean(document.root(), page_url);
    // The parser gives every document a head.
    document
        .tree
        .head()
        .ok_or("the page has no head")?
        .prepend_html(HEAD);
    let out = document.html().to_string();
    if out.len() > MAX_ARCHIVE_BYTES {
        return Err(too_large());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::path::Path;

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../fixtures/web")
                .join(name),
        )
        .unwrap()
    }

    /// The assets of `archive.html`; everything else is a 404.
    fn site(url: &str) -> Result<Page, String> {
        let (name, mime) = match url {
            "https://example.com/articles/img/pic.png" => ("archive-pixel.png", "image/png"),
            "https://example.com/static/site.css" => ("archive.css", "text/css; charset=utf-8"),
            "https://example.com/img/bg.png" => ("archive-pixel.png", "image/png"),
            _ => return Err(format!("{url}: 404")),
        };
        Ok(Page {
            bytes: fixture(name),
            content_type: Some(mime.into()),
        })
    }

    fn page() -> String {
        String::from_utf8(fixture("archive.html")).unwrap()
    }

    const PAGE_URL: &str = "https://example.com/articles/one";

    #[test]
    fn inlines_the_image_and_the_style_sheet() {
        let out = inline_page(&page(), PAGE_URL, &site).unwrap();
        assert!(
            out.contains("<img src=\"data:image/png;base64,iVBOR"),
            "{out}"
        );
        assert!(
            out.contains("<style>body { background: url(\"data:image/png;base64,"),
            "{out}"
        );
        assert!(out.contains("h1 { color: #036; }"));
        assert!(!out.contains("<link"), "{out}");
        assert!(!out.contains("srcset"));
        assert!(!out.contains("pic.png"));
        assert!(out.contains("<h1>Archive Page</h1>"));
    }

    #[test]
    fn drops_scripts_and_keeps_missing_assets_as_absolute_links() {
        let out = cleaned(&page());
        assert!(!out.contains("<script") && !out.contains("alert") && !out.contains("app.js"));
        assert!(
            out.contains("src=\"https://cdn.test/missing.png\""),
            "{out}"
        );
    }

    #[test]
    fn the_file_declares_utf8_and_its_policy_first() {
        let out = inline_page(&page(), PAGE_URL, &site).unwrap();
        assert!(
            out.starts_with(&format!("<!DOCTYPE html><html lang=\"en\"><head>{HEAD}")),
            "{out}"
        );
        assert_eq!(out.matches("charset").count(), 1, "{out}");
        let out = inline_page("<p>plain</p>", PAGE_URL, &site).unwrap();
        assert_eq!(
            out,
            format!("<html><head>{HEAD}</head><body><p>plain</p></body></html>")
        );
    }

    #[test]
    fn active_content_is_removed() {
        let html = "<body onload=\"x()\"><img src=\"a.png\" onerror=\"x()\">\
                    <a href=\"JavaScript:x()\" title=t>l</a><iframe src=f></iframe>\
                    <meta http-equiv=refresh content=\"0;url=//e\"><p>ok</p>";
        let out = cleaned(html);
        for bad in ["onload", "onerror", "avascript", "<iframe", "http-equiv"] {
            assert!(!out.contains(bad), "{bad}: {out}");
        }
        assert!(
            out.contains("<a title=\"t\">l</a>") && out.contains("<p>ok</p>"),
            "{out}"
        );
    }

    /// The output without the policy, which names `script` itself.
    fn cleaned(html: &str) -> String {
        inline_page(html, PAGE_URL, &site)
            .unwrap()
            .replace(HEAD, "")
    }

    /// The elements and attributes a browser would read from `html` that run something.
    fn runs(html: &str) -> Vec<String> {
        let document = Document::from(html);
        let mut found = Vec::new();
        for node in document.root().descendants() {
            let name = node.node_name().unwrap_or_default().to_string();
            if node.is_element() && REMOVED.contains(&name.as_str()) {
                found.push(name.clone());
            }
            for a in node.attrs() {
                if is_active(&a.name.local, &a.value) {
                    found.push(format!("{name} {}", a.name.local));
                }
            }
        }
        found
    }

    #[test]
    fn a_quote_that_opens_no_value_does_not_hide_a_script() {
        let out = cleaned("<a b=c' ><script>alert(1)</script><p title='>x</p>");
        assert!(!out.contains("<script") && !out.contains("alert"), "{out}");
    }

    #[test]
    fn markup_that_confuses_a_scanner_stays_inert() {
        for html in [
            "<a b=c' ><img src=x onerror=alert(1)><p title='>x</p>",
            "<a b=\"><script>alert(1)</script>\">x</a>",
            "<p a'b><script>alert(1)</script>",
            "<!--> <script>alert(1)</script> -->",
            "<!-- a --!><script>alert(1)</script> -->",
            "<title></title ><script>alert(1)</script>",
            "<style></style/><script>alert(1)</script>",
            "<svg><style><img src=x onerror=alert(1)></style></svg>",
            "<svg><style>&lt;img src=x onerror=alert(1)&gt;</style></svg>",
            "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
            "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\"></noscript>",
            "<template><img src=x onerror=alert(1)><script>alert(1)</script></template>",
            "<iframe srcdoc=\"<script>alert(1)</script>\"></iframe>",
            "<a href=\"java\tscript&#58;alert(1)\">l</a>",
            "<svg><a xlink:href=\"javascript:alert(1)\">l</a></svg>",
            "<svg><a href=\"#a\" xlink:href=\"javascript:alert(1)\">l</a></svg>",
            "<form><button formaction=javascript:alert(1)>b</button></form>",
        ] {
            let out = cleaned(html);
            assert_eq!(runs(&out), Vec::<String>::new(), "{html}: {out}");
        }
    }

    #[test]
    fn a_deeply_nested_page_is_cleaned() {
        let html = format!("{}<script>alert(1)</script>", "<span>".repeat(20_000));
        let out = cleaned(&html);
        assert!(!out.contains("<script"), "script kept");
    }

    #[test]
    fn a_fetched_style_sheet_cannot_close_its_element() {
        let evil = |_: &str| {
            Ok(Page {
                bytes: b"a::after { content: \"</style><script>alert(1)</script>\" }".to_vec(),
                content_type: Some("text/css".into()),
            })
        };
        let out = inline_page("<link rel=stylesheet href=a.css>", PAGE_URL, &evil)
            .unwrap()
            .replace(HEAD, "");
        assert!(!out.contains("<script"), "{out}");
        assert_eq!(out.matches("</style>").count(), 1, "{out}");
    }

    #[test]
    fn a_comment_is_dropped_and_an_unclosed_script_takes_the_rest() {
        let out = cleaned("<!-- <script src=a.js> --><p>content</p>");
        assert!(
            out.contains("<p>content</p>") && !out.contains("a.js"),
            "{out}"
        );
        // As in a browser: everything after the tag is the script.
        let out = cleaned("<p>before</p><script src=a.js><p>content</p>");
        assert!(
            out.contains("<p>before</p>") && !out.contains("content"),
            "{out}"
        );
    }

    #[test]
    fn media_is_kept_and_alternate_sheets_are_not_applied() {
        let html = "<link rel=stylesheet media=print href=/static/site.css>\
                    <link rel=\"alternate stylesheet\" href=/static/site.css>";
        let out = inline_page(html, PAGE_URL, &site).unwrap();
        assert!(out.contains("<style media=\"print\">"), "{out}");
        assert_eq!(out.matches("<style").count(), 1, "{out}");
    }

    #[test]
    fn style_attributes_and_elements_are_inlined() {
        let html = "<head><style>p { background: url(img/pic.png) }</style></head>\
                    <div style=\"background:url('img/pic.png')\">x</div>";
        let out = inline_page(html, PAGE_URL, &site).unwrap();
        assert_eq!(out.matches("data:image/png;base64,").count(), 2, "{out}");
        assert!(!out.contains("img/pic.png"));
    }

    #[test]
    fn a_greater_than_in_an_attribute_does_not_end_the_tag() {
        let html = "<img alt=\"a > b\" src=\"img/pic.png\"><p>after</p>";
        let out = inline_page(html, PAGE_URL, &site).unwrap();
        assert!(out.contains("alt=\"a &gt; b\""), "{out}");
        assert!(out.contains("<p>after</p>"));
    }

    #[test]
    fn assets_over_the_limits_stay_links() {
        let big = |_: &str| {
            Ok(Page {
                bytes: vec![0; MAX_ASSET_BYTES + 1],
                content_type: Some("image/png".into()),
            })
        };
        let out = inline_page("<img src=\"a.png\">", PAGE_URL, &big).unwrap();
        assert!(
            out.contains("<img src=\"https://example.com/articles/a.png\">"),
            "{out}"
        );

        // An asset of 2 MiB is 2.7 MiB as base64: three fit, the fourth does not.
        let two_mib = |_: &str| {
            Ok(Page {
                bytes: vec![0; MAX_ASSET_BYTES],
                content_type: Some("image/png".into()),
            })
        };
        let html = "<img src=\"a.png\">".repeat(6);
        let out = inline_page(&html, PAGE_URL, &two_mib).unwrap();
        assert_eq!(out.matches("data:image/png").count(), 3);
        assert!(out.len() <= MAX_ARCHIVE_BYTES);
    }

    #[test]
    fn a_page_over_the_limit_is_refused() {
        let html = "x".repeat(MAX_ARCHIVE_BYTES + 1);
        assert!(inline_page(&html, PAGE_URL, &site).is_err());
    }

    #[test]
    fn every_asset_is_fetched_once_at_most_per_reference() {
        let seen = RefCell::new(Vec::new());
        let spy = |url: &str| {
            seen.borrow_mut().push(url.to_string());
            site(url)
        };
        inline_page(&page(), PAGE_URL, &spy).unwrap();
        let seen = seen.into_inner();
        assert!(seen.contains(&"https://example.com/static/site.css".to_string()));
        assert!(!seen.iter().any(|u| u.contains("app.js")), "{seen:?}");
    }

    #[test]
    fn mime_comes_from_the_header_then_the_extension() {
        assert_eq!(
            mime_of("https://x.test/a.png", Some("image/webp; q=1")),
            "image/webp"
        );
        assert_eq!(
            mime_of("https://x.test/a.svg?v=1", Some("text/html")),
            "image/svg+xml"
        );
        assert_eq!(
            mime_of("https://x.test/a", None),
            "application/octet-stream"
        );
    }
}
