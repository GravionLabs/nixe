//! `links.colors` (#681): the color of each collection of links, and what follows its folder.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{Map, Value};

use super::follow::moved_path;
use super::write::{ensure_schema_version, save};
use super::{load_for_write, vault_path, Config, Entry, LINK_COLORS, SOURCE};

/// The links folder of the configuration in `json`: the role `links`, else `Links`.
pub(super) fn links_folder_in(json: &Map<String, Value>) -> String {
    json.get("folders")
        .and_then(|folders| folders.get("links"))
        .and_then(Entry::from_value)
        .and_then(|entry| vault_path(&entry.path).ok().flatten())
        .unwrap_or_else(|| crate::links::DEFAULT_FOLDER.to_string())
}

/// `links.colors` of `json`, when both are objects.
fn colors_in(json: &mut Map<String, Value>) -> Option<&mut Map<String, Value>> {
    json.get_mut("links")?.get_mut("colors")?.as_object_mut()
}

/// Drops `links.colors`, and `links`, once they hold nothing.
fn drop_empty_colors(json: &mut Map<String, Value>) {
    let Some(Value::Object(links)) = json.get_mut("links") else {
        return;
    };
    if links
        .get("colors")
        .and_then(Value::as_object)
        .is_some_and(Map::is_empty)
    {
        links.shift_remove("colors");
        if links.is_empty() {
            json.shift_remove("links");
        }
    }
}

/// The key of a collection in `links.colors`: its folder below the links folder.
fn collection_key(collection: &str) -> Result<String, String> {
    match vault_path(collection) {
        Ok(Some(path)) => Ok(path),
        _ => Err(format!("{collection} is no collection")),
    }
}

impl Config {
    /// `links.colors`: the color of each collection, by its path below the links folder. A value
    /// that is not one of [`LINK_COLORS`] is left out, so it reads as the default color.
    pub fn link_colors(&self) -> BTreeMap<String, String> {
        let Some(colors) = self.section("links", "colors").and_then(Value::as_object) else {
            return BTreeMap::new();
        };
        colors
            .iter()
            .filter_map(|(path, color)| {
                let color = color.as_str()?;
                LINK_COLORS
                    .contains(&color)
                    .then(|| (path.clone(), color.to_string()))
            })
            .collect()
    }
}

/// Stores the color of the collection `collection` (below the links folder) in `links.colors`;
/// `None` removes it (the default color). Every other key stays, in its order.
pub fn set_link_color(root: &Path, collection: &str, color: Option<&str>) -> Result<(), String> {
    let key = collection_key(collection)?;
    if let Some(color) = color {
        if !LINK_COLORS.contains(&color) {
            return Err(format!("{color} is not a collection color"));
        }
    }
    let mut json = load_for_write(root)?;
    let Some(color) = color else {
        if colors_in(&mut json)
            .and_then(|colors| colors.shift_remove(&key))
            .is_none()
        {
            return Ok(());
        }
        drop_empty_colors(&mut json);
        return save(root, json);
    };
    let links = json
        .entry("links")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| format!("{SOURCE}: links is not an object; not changed"))?;
    let colors = links
        .entry("colors")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| format!("{SOURCE}: links.colors is not an object; not changed"))?;
    if colors.get(&key).and_then(Value::as_str) == Some(color) {
        return Ok(());
    }
    colors.insert(key, Value::from(color));
    ensure_schema_version(&mut json);
    save(root, json)
}

/// Removes the colors of the folder `path` (vault-relative) and of every folder below it, for a
/// folder that was deleted. Returns how many; the file is not read for a write when none is stored.
pub fn forget_link_colors(root: &Path, path: &str) -> Result<usize, String> {
    let Ok(Some(path)) = vault_path(path) else {
        return Ok(0);
    };
    let config = Config::load(root);
    let links = links_folder_in(&config.json);
    let below = |key: &str| moved_path(&format!("{links}/{key}"), &path, &path).is_some();
    let stored = config.section("links", "colors").and_then(Value::as_object);
    if !stored.is_some_and(|colors| colors.keys().any(|key| below(key))) {
        return Ok(0);
    }
    let mut json = load_for_write(root)?;
    let Some(colors) = colors_in(&mut json) else {
        return Ok(0);
    };
    let before = colors.len();
    colors.retain(|key, _| !below(key));
    let removed = before - colors.len();
    drop_empty_colors(&mut json);
    save(root, json)?;
    Ok(removed)
}

/// The keys of `links.colors` after the folder `from` became `to`: a key at or below `from`
/// follows into the links folder `after`, and goes when it leaves it. A folder that arrives drops
/// the colors stored for its new place. Returns how many keys changed.
pub(super) fn follow_link_colors(
    json: &mut Map<String, Value>,
    (before, after): (&str, &str),
    (from, to): (&str, &str),
    folder: bool,
) -> usize {
    let Some(colors) = colors_in(json) else {
        return 0;
    };
    let mut changed = 0;
    // The new key of each entry; `None` drops it.
    let keys: Vec<Option<String>> = colors
        .keys()
        .map(|key| {
            let full = format!("{before}/{key}");
            if let Some(moved) = moved_path(&full, from, to) {
                let new = moved.strip_prefix(after).and_then(|k| k.strip_prefix('/'));
                if new != Some(key.as_str()) {
                    changed += 1;
                }
                return new.map(str::to_string);
            }
            let stale = folder && moved_path(&format!("{after}/{key}"), to, to).is_some();
            if stale {
                changed += 1;
                return None;
            }
            Some(key.clone())
        })
        .collect();
    if changed > 0 {
        let old = std::mem::take(colors);
        for ((_, value), key) in old.into_iter().zip(keys) {
            if let Some(key) = key {
                colors.insert(key, value);
            }
        }
        drop_empty_colors(json);
    }
    changed
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::super::rename_roles;
    use super::super::test_support::{keys, read_json, vault};
    use super::*;
    use crate::test_dir::TestDir;

    fn colors(root: &Path) -> Vec<(String, String)> {
        Config::load(root).link_colors().into_iter().collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn the_link_colors_are_read_and_an_unknown_value_is_left_out() {
        let root = vault(
            "colors-read",
            Some(
                r#"{"links":{"colors":{"Recipes":"red","Recipes/Cakes":"blue","Odd":"mauve","Num":3}}}"#,
            ),
        );
        assert_eq!(
            colors(&root),
            pairs(&[("Recipes", "red"), ("Recipes/Cakes", "blue")])
        );
        for config in [
            None,
            Some(r#"{"links":{}}"#),
            Some(r#"{"links":{"colors":[]}}"#),
            Some("{ not json"),
        ] {
            assert!(
                colors(&vault("colors-none", config)).is_empty(),
                "{config:?}"
            );
        }
    }

    #[test]
    fn setting_a_color_keeps_the_other_keys_and_their_order() {
        let root = vault(
            "colors-set",
            Some(r#"{"language":"de","links":{"archive":["html"]},"zeta":1}"#),
        );
        set_link_color(&root, "Recipes/", Some("red")).unwrap();
        set_link_color(&root, "Work", Some("blue")).unwrap();
        set_link_color(&root, "Recipes", Some("green")).unwrap();
        let json = read_json(&root);
        assert_eq!(keys(&json), ["language", "links", "zeta", "schemaVersion"]);
        assert_eq!(keys(&json["links"]), ["archive", "colors"]);
        assert_eq!(keys(&json["links"]["colors"]), ["Recipes", "Work"]);
        assert_eq!(json["links"]["colors"]["Recipes"], "green");
        // The default color removes the key; the empty map goes with the last one.
        set_link_color(&root, "Recipes", None).unwrap();
        set_link_color(&root, "Work", None).unwrap();
        assert_eq!(keys(&read_json(&root)["links"]), ["archive"]);
    }

    #[test]
    fn a_color_creates_the_file_and_the_default_color_writes_nothing() {
        let root = vault("colors-new", None);
        set_link_color(&root, "Recipes", None).unwrap();
        assert!(!root.join(SOURCE).exists());
        set_link_color(&root, "Recipes", Some("teal")).unwrap();
        assert_eq!(
            read_json(&root),
            serde_json::json!({"links":{"colors":{"Recipes":"teal"}},"schemaVersion":2})
        );
        set_link_color(&root, "Recipes", None).unwrap();
        assert_eq!(read_json(&root), serde_json::json!({"schemaVersion":2}));
    }

    #[test]
    fn a_color_is_not_written_into_a_broken_or_newer_file() {
        for text in [
            "{ not json",
            "[1]",
            r#"{"schemaVersion":3}"#,
            r#"{"links":"x"}"#,
            r#"{"links":{"colors":"x"}}"#,
        ] {
            let root = vault("colors-keep", Some(text));
            assert!(set_link_color(&root, "A", Some("red")).is_err(), "{text}");
            assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
        }
        let root = vault("colors-bad", None);
        assert!(set_link_color(&root, "A", Some("mauve")).is_err());
        assert!(set_link_color(&root, "", Some("red")).is_err());
        assert!(set_link_color(&root, "../A", Some("red")).is_err());
        assert!(!root.join(SOURCE).exists());
    }

    /// A vault with colors, in which the folder `to` exists, as after a rename.
    fn renamed(config: &str, from: &str, to: &str) -> TestDir {
        let root = vault("colors-follow", Some(config));
        fs::create_dir_all(root.join(to)).unwrap();
        rename_roles(&root, from, to).unwrap();
        root
    }

    #[test]
    fn a_renamed_or_moved_collection_takes_its_colors_along() {
        let config = r#"{"links":{"colors":{"A":"red","A/Sub":"blue","AB":"green","Z":"teal"}}}"#;
        let root = renamed(config, "Links/A", "Links/Z/New");
        assert_eq!(
            keys(&read_json(&root)["links"]["colors"]),
            ["Z/New", "Z/New/Sub", "AB", "Z"]
        );
        assert_eq!(
            colors(&root),
            pairs(&[
                ("AB", "green"),
                ("Z", "teal"),
                ("Z/New", "red"),
                ("Z/New/Sub", "blue")
            ])
        );
    }

    #[test]
    fn a_collection_that_leaves_the_links_folder_loses_its_colors() {
        let config = r#"{"links":{"archive":[],"colors":{"A":"red","A/Sub":"blue","B":"green"}}}"#;
        let root = renamed(config, "Links/A", "Elsewhere/A");
        assert_eq!(colors(&root), pairs(&[("B", "green")]));
        // The last one takes the map with it.
        let root = renamed(r#"{"links":{"colors":{"A":"red"}}}"#, "Links/A", "A");
        assert_eq!(read_json(&root), serde_json::json!({}));
    }

    #[test]
    fn a_folder_that_arrives_does_not_take_a_color_that_was_left_there() {
        let config = r#"{"links":{"colors":{"A":"red","Old":"blue","Old/Sub":"green"}}}"#;
        let root = renamed(config, "Elsewhere", "Links/Old");
        assert_eq!(colors(&root), pairs(&[("A", "red")]));
    }

    #[test]
    fn the_colors_stay_when_the_links_folder_itself_is_renamed() {
        let root = renamed(
            r#"{"folders":{"links":"Web"},"links":{"colors":{"A":"red"}}}"#,
            "Web",
            "Bookmarks",
        );
        assert_eq!(colors(&root), pairs(&[("A", "red")]));
        // Without the role the links folder stays `Links`: the collections left it.
        let root = renamed(r#"{"links":{"colors":{"A":"red"}}}"#, "Links", "Web");
        assert!(colors(&root).is_empty());
    }

    #[test]
    fn a_rename_elsewhere_does_not_write_the_file() {
        let text = r#"{"links":{"colors":{"A":"red"}}}"#;
        let root = renamed(text, "Notes/A", "Notes/B");
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
    }

    #[test]
    fn a_deleted_folder_loses_its_colors_and_those_below_it() {
        let config = r#"{"links":{"colors":{"A":"red","A/Sub":"blue","AB":"green"}}}"#;
        let root = vault("colors-forget", Some(config));
        assert_eq!(forget_link_colors(&root, "Notes/A").unwrap(), 0);
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), config);
        assert_eq!(forget_link_colors(&root, "Links/A").unwrap(), 2);
        assert_eq!(colors(&root), pairs(&[("AB", "green")]));
        // The whole links folder.
        assert_eq!(forget_link_colors(&root, "Links").unwrap(), 1);
        assert!(colors(&root).is_empty());
    }

    #[test]
    fn deleting_never_writes_a_newer_file_and_ignores_one_without_colors() {
        let text = r#"{"schemaVersion":3,"links":{"colors":{"A":"red"}}}"#;
        let root = vault("colors-newer", Some(text));
        assert!(forget_link_colors(&root, "Links/A").is_err());
        assert_eq!(forget_link_colors(&root, "Links/B").unwrap(), 0);
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
    }
}
