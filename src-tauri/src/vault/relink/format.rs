//! The path form of new links (#70, #1621).

use std::fs;
use std::path::Path;

/// The path form of new links: `newNotes.linkFormat` of `.nixe/config.json`, else `newLinkFormat`
/// of `.obsidian/app.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkFormat {
    /// The shortest path that still names the note (Obsidian's default).
    #[default]
    Shortest,
    /// Relative to the note that holds the link.
    Relative,
    /// From the vault root.
    Absolute,
}

/// The link format of the vault: `newNotes.linkFormat` of `.nixe/config.json`, else
/// `newLinkFormat` of `.obsidian/app.json`; `Shortest` when neither sets a known value.
pub fn link_format(root: &Path) -> LinkFormat {
    link_format_sourced(root).0
}

/// [`link_format`] with the vault-relative file it comes from (`.obsidian/app.json` when neither
/// sets it).
pub fn link_format_sourced(root: &Path) -> (LinkFormat, &'static str) {
    if let Some(format) = crate::vault::config::Config::load(root).link_format() {
        return (format, crate::vault::config::SOURCE);
    }
    let value = fs::read_to_string(root.join(".obsidian").join("app.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|j| j.get("newLinkFormat")?.as_str().map(str::to_string));
    let format = match value.as_deref() {
        Some("relative") => LinkFormat::Relative,
        Some("absolute") => LinkFormat::Absolute,
        _ => LinkFormat::Shortest,
    };
    (format, ".obsidian/app.json")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn reads_the_link_format_from_app_json() {
        let root = TestDir::new("nixe-relink-fmt-");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        assert_eq!(link_format(&root), LinkFormat::Shortest);
        for (value, want) in [
            ("relative", LinkFormat::Relative),
            ("absolute", LinkFormat::Absolute),
            ("shortest", LinkFormat::Shortest),
            ("odd", LinkFormat::Shortest),
        ] {
            fs::write(
                root.join(".obsidian/app.json"),
                format!("{{\"newLinkFormat\":\"{value}\"}}"),
            )
            .unwrap();
            assert_eq!(link_format(&root), want, "{value}");
        }
        fs::write(root.join(".obsidian/app.json"), "not json").unwrap();
        assert_eq!(link_format(&root), LinkFormat::Shortest);
    }

    #[test]
    fn the_link_format_of_the_config_wins_over_app_json() {
        let root = TestDir::new("nixe-relink-fmt-nixe-");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(
            root.join(".obsidian/app.json"),
            r#"{"newLinkFormat":"relative"}"#,
        )
        .unwrap();
        for (value, want) in [
            ("absolute", LinkFormat::Absolute),
            ("shortest", LinkFormat::Shortest),
            ("relative", LinkFormat::Relative),
        ] {
            fs::write(
                root.join(".nixe/config.json"),
                format!("{{\"newNotes\":{{\"linkFormat\":\"{value}\"}}}}"),
            )
            .unwrap();
            assert_eq!(link_format(&root), want, "{value}");
        }
        fs::remove_file(root.join(".obsidian/app.json")).unwrap();
        fs::write(
            root.join(".nixe/config.json"),
            r#"{"newNotes":{"linkFormat":"odd"}}"#,
        )
        .unwrap();
        assert_eq!(link_format(&root), LinkFormat::Shortest);
        fs::write(
            root.join(".nixe/config.json"),
            r#"{"newNotes":{"linkFormat":"absolute"}}"#,
        )
        .unwrap();
        assert_eq!(link_format(&root), LinkFormat::Absolute);
    }
}
