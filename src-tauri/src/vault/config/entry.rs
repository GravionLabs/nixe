//! A `folders` or `files` entry and what the frontend gets of the configuration.

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::{Map, Value};

/// A `folders` or `files` entry: a path, or an object with `path` and `description`. The keys of
/// the object that Nixe does not know are kept (`extra`) so a write gives them back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub path: String,
    pub description: Option<String>,
    #[serde(skip)]
    pub extra: Map<String, Value>,
    /// Set by `layout` for the frontend: the folder or file of the entry does not exist.
    pub missing: bool,
}

impl Entry {
    pub(crate) fn from_value(value: &Value) -> Option<Entry> {
        match value {
            Value::String(path) => Some(Entry {
                path: path.clone(),
                description: None,
                extra: Map::new(),
                missing: false,
            }),
            Value::Object(object) => {
                let mut extra = object.clone();
                let path = extra.remove("path")?.as_str()?.to_string();
                let description = match extra.remove("description") {
                    Some(Value::String(d)) => Some(d),
                    Some(other) => {
                        // Not a string: kept as it was.
                        extra.insert("description".into(), other);
                        None
                    }
                    None => None,
                };
                Some(Entry {
                    path,
                    description,
                    extra,
                    missing: false,
                })
            }
            _ => None,
        }
    }

    /// The JSON form for a write: the short form when the entry is only a path.
    pub fn to_value(&self) -> Value {
        if self.description.is_none() && self.extra.is_empty() {
            return Value::String(self.path.clone());
        }
        let mut object = Map::new();
        object.insert("path".into(), Value::String(self.path.clone()));
        if let Some(d) = &self.description {
            object.insert("description".into(), Value::String(d.clone()));
        }
        for (k, v) in &self.extra {
            object.insert(k.clone(), v.clone());
        }
        Value::Object(object)
    }
}

/// What the frontend gets of the configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Layout {
    pub language: Option<String>,
    pub folders: BTreeMap<String, Entry>,
    pub files: BTreeMap<String, Entry>,
    /// `inbox.convert` (#949): photos and scans written into the inbox are shrunk.
    #[serde(rename = "inboxConvert")]
    pub inbox_convert: bool,
}

impl Default for Layout {
    fn default() -> Self {
        Layout {
            language: None,
            folders: BTreeMap::new(),
            files: BTreeMap::new(),
            inbox_convert: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    #[test]
    fn an_unknown_key_of_an_entry_is_kept_on_write() {
        let object: Value =
            serde_json::from_str(r#"{"path":"In","description":"loose","color":"red","order":3}"#)
                .unwrap();
        let entry = Entry::from_value(&object).unwrap();
        assert_eq!(entry.extra["color"], "red");
        assert_eq!(entry.to_value(), object);
        let short = Entry::from_value(&Value::String("In".into())).unwrap();
        assert_eq!(short.to_value(), Value::String("In".into()));
    }
}
