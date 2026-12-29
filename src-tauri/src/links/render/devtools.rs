//! Reads the answers of the DevTools methods that the render window of Windows calls
//! (`windows.rs`), as the JSON text of WebView2.

use serde_json::Value;

use super::RenderError;

/// The HTML in the answer of `Runtime.evaluate` of `document.documentElement.outerHTML`.
pub fn html(answer: &str) -> Result<String, RenderError> {
    let mut answer: Value = serde_json::from_str(answer)
        .map_err(|e| RenderError::Failed(format!("the answer of the web view is no JSON: {e}")))?;
    if let Some(details) = answer.get("exceptionDetails") {
        // `text` is only "Uncaught"; the exception itself has the message.
        let reason = details["exception"]["description"]
            .as_str()
            .or_else(|| details["text"].as_str())
            .unwrap_or("an exception");
        return Err(RenderError::Failed(format!(
            "the script of the web view failed: {reason}"
        )));
    }
    match answer.pointer_mut("/result/value").map(Value::take) {
        Some(Value::String(html)) => Ok(html),
        _ => Err(RenderError::Failed("the page has no DOM".into())),
    }
}

/// Whether the render window holds the page of its address, from the answer of
/// `Page.getFrameTree`. The load event of WebView2 also comes for a navigation that failed, and for
/// an address that is a download, which the window cancels (`download_cancelled`). A page that
/// loaded and started a download on its own passes.
pub fn loaded(answer: &str, download_cancelled: bool) -> Result<(), RenderError> {
    let answer: Value = serde_json::from_str(answer)
        .map_err(|e| RenderError::Failed(format!("the answer of the web view is no JSON: {e}")))?;
    let frame = &answer["frameTree"]["frame"];
    let Some(address) = frame["url"].as_str() else {
        return Err(RenderError::Failed("the web view named no page".into()));
    };
    let failed = frame["unreachableUrl"]
        .as_str()
        .is_some_and(|u| !u.is_empty());
    if !failed && (address.starts_with("http://") || address.starts_with("https://")) {
        return Ok(());
    }
    // Nothing took the place of the empty page that the window starts with.
    let empty = address.is_empty() || address == "about:blank";
    Err(RenderError::Failed(
        if !failed && empty && download_cancelled {
            "the address is a download, not a page".into()
        } else {
            "the page did not load".into()
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reason(answer: &str) -> String {
        html(answer).unwrap_err().to_string()
    }

    fn tree(frame: &str) -> String {
        format!(r#"{{"frameTree":{{"frame":{frame}}}}}"#)
    }

    fn not_loaded(frame: &str, download_cancelled: bool) -> String {
        loaded(&tree(frame), download_cancelled)
            .unwrap_err()
            .to_string()
    }

    #[test]
    fn a_loaded_web_page_passes_also_with_a_cancelled_download() {
        for address in ["http://127.0.0.1:1/", "https://example.com/a?b=1"] {
            let answer = tree(&format!(r#"{{"id":"1","url":"{address}"}}"#));
            assert_eq!(loaded(&answer, false), Ok(()), "{address}");
            assert_eq!(loaded(&answer, true), Ok(()), "{address}");
        }
    }

    #[test]
    fn a_frame_with_an_unreachable_address_did_not_load() {
        let frame = r#"{"url":"https://example.com/","unreachableUrl":"https://example.com/"}"#;
        assert_eq!(not_loaded(frame, false), "the page did not load");
        assert_eq!(not_loaded(frame, true), "the page did not load");
    }

    #[test]
    fn the_error_page_of_the_browser_did_not_load() {
        let frame = r#"{"url":"chrome-error://chromewebdata/"}"#;
        assert_eq!(not_loaded(frame, false), "the page did not load");
    }

    #[test]
    fn an_empty_page_did_not_load_and_names_a_cancelled_download() {
        for frame in [r#"{"url":""}"#, r#"{"url":"about:blank"}"#] {
            assert_eq!(not_loaded(frame, false), "the page did not load", "{frame}");
            assert_eq!(
                not_loaded(frame, true),
                "the address is a download, not a page",
                "{frame}"
            );
        }
    }

    #[test]
    fn an_answer_without_a_frame_is_an_error() {
        for answer in ["{}", "null", r#"{"frameTree":{"frame":{}}}"#] {
            let reason = loaded(answer, false).unwrap_err().to_string();
            assert_eq!(reason, "the web view named no page", "{answer}");
        }
        let reason = loaded("<html>", false).unwrap_err().to_string();
        assert!(
            reason.starts_with("the answer of the web view is no JSON: "),
            "{reason}"
        );
    }

    #[test]
    fn the_string_value_is_the_html() {
        let answer = r#"{"result":{"type":"string","value":"<html lang=\"de\">\n<p>Grüße, \u65e5\u672c 🎉</p></html>"}}"#;
        assert_eq!(
            html(answer).unwrap(),
            "<html lang=\"de\">\n<p>Grüße, 日本 🎉</p></html>"
        );
    }

    #[test]
    fn an_exception_is_an_error_with_its_reason() {
        let described = r#"{"result":{"type":"object","value":"x"},"exceptionDetails":{"text":"Uncaught","exception":{"description":"TypeError: no document"}}}"#;
        assert_eq!(
            reason(described),
            "the script of the web view failed: TypeError: no document"
        );
        let bare = r#"{"result":{"type":"undefined"},"exceptionDetails":{"text":"Uncaught"}}"#;
        assert_eq!(reason(bare), "the script of the web view failed: Uncaught");
    }

    #[test]
    fn an_answer_without_a_string_value_is_an_error() {
        for answer in [
            "{}",
            "null",
            r#"{"result":{"type":"undefined"}}"#,
            r#"{"result":{"type":"number","value":3}}"#,
        ] {
            assert_eq!(reason(answer), "the page has no DOM", "{answer}");
        }
    }

    #[test]
    fn an_answer_that_is_no_json_is_an_error() {
        for answer in ["", "<html>", r#"{"result":"#] {
            let reason = reason(answer);
            assert!(
                reason.starts_with("the answer of the web view is no JSON: "),
                "{reason}"
            );
        }
    }
}
