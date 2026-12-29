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

#[cfg(test)]
mod tests {
    use super::*;

    fn reason(answer: &str) -> String {
        html(answer).unwrap_err().to_string()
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
