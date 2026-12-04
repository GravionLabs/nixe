//! The Wallabag JSON export: an array of entries `{"url", "title", "content" (HTML), "tags":
//! [{"label"}], "is_archived", "is_starred", "created_at", …}`. `content` is the extracted
//! article; it becomes the reader text, so nothing is fetched. Annotations are not imported.

use serde_json::Value;

use super::{saved_from_iso, Entry};

/// Whether `value` looks like a Wallabag export: a non-empty array of objects that have a `url`
/// and a Wallabag key. An empty array is no export, a Linkwarden backup is an object.
pub fn is_export(value: &Value) -> bool {
    value.as_array().is_some_and(|a| {
        !a.is_empty()
            && a.iter().all(|e| {
                e.get("url").is_some()
                    && ["content", "is_archived", "is_starred", "created_at"]
                        .iter()
                        .any(|k| e.get(k).is_some())
            })
    })
}

fn text(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Wallabag writes the flags as booleans in the JSON and as `0` / `1` in some versions.
fn flag(value: &Value, key: &str) -> bool {
    match value.get(key) {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().is_some_and(|n| n != 0),
        _ => false,
    }
}

pub fn parse(value: &Value) -> Result<Vec<Entry>, String> {
    let items = value.as_array().ok_or("the export is not an array")?;
    Ok(items
        .iter()
        .filter_map(|item| {
            Some(Entry {
                url: text(item, "url")?,
                title: text(item, "title"),
                tags: item
                    .get("tags")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|t| match t {
                        Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
                        _ => text(t, "label"),
                    })
                    .collect(),
                saved: text(item, "created_at").and_then(|c| saved_from_iso(&c)),
                read: flag(item, "is_archived"),
                pinned: flag(item, "is_starred"),
                html: text(item, "content"),
                ..Entry::default()
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        serde_json::from_str(
            &std::fs::read_to_string(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../fixtures/import/wallabag.json"),
            )
            .unwrap(),
        )
        .unwrap()
    }

    #[test]
    fn entries_carry_flags_tags_date_and_content() {
        let entries = parse(&fixture()).unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].title.as_deref(), Some("Wallabag in practice"));
        assert!(entries[0].read && entries[0].pinned);
        assert_eq!(entries[0].tags, ["reading", "self-hosted"]);
        assert_eq!(
            entries[0].saved.as_deref(),
            Some("2023-11-14T22:13:20+00:00")
        );
        assert!(entries[0].html.as_deref().unwrap().contains("<p>"));
        assert!(!entries[1].read && !entries[1].pinned);
        assert_eq!(entries[2].tags, ["reading"]);
    }

    #[test]
    fn only_an_array_of_entries_is_an_export() {
        assert!(is_export(&fixture()));
        assert!(!is_export(&serde_json::json!([])));
        assert!(!is_export(&serde_json::json!([{"name": "x"}])));
        assert!(!is_export(&serde_json::json!({"collections": []})));
    }

    #[test]
    fn numeric_flags_and_plain_tags() {
        let v = serde_json::json!([{"url": "https://a.test/", "is_archived": 1, "is_starred": 0, "tags": ["x"]}]);
        let e = parse(&v).unwrap();
        assert!(e[0].read && !e[0].pinned);
        assert_eq!(e[0].tags, ["x"]);
    }
}
