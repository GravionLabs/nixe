//! The path form of new links (#70, #1621).

use std::path::Path;

/// The path form of new links: `newNotes.linkFormat` of `.nixe/config.json`.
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

/// The link format of the vault: `newNotes.linkFormat` of `.nixe/config.json`; `Shortest` when it
/// sets no known value. `.obsidian/app.json` is not read (ADR 0007).
pub fn link_format(root: &Path) -> LinkFormat {
    crate::vault::config::Config::load(root)
        .link_format()
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    #[test]
    fn the_link_format_comes_from_the_config() {
        let root = TestDir::new("nixe-relink-fmt-nixe-");
        fs::create_dir_all(root.join(".nixe")).unwrap();
        assert_eq!(link_format(&root), LinkFormat::Shortest);
        for (value, want) in [
            ("absolute", LinkFormat::Absolute),
            ("shortest", LinkFormat::Shortest),
            ("relative", LinkFormat::Relative),
            ("odd", LinkFormat::Shortest),
        ] {
            fs::write(
                root.join(".nixe/config.json"),
                format!("{{\"newNotes\":{{\"linkFormat\":\"{value}\"}}}}"),
            )
            .unwrap();
            assert_eq!(link_format(&root), want, "{value}");
        }
        fs::write(root.join(".nixe/config.json"), "not json").unwrap();
        assert_eq!(link_format(&root), LinkFormat::Shortest);
    }

    #[test]
    fn the_link_format_of_app_json_is_ignored() {
        let root = TestDir::new("nixe-relink-fmt-obsidian-");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(
            root.join(".obsidian/app.json"),
            r#"{"newLinkFormat":"relative"}"#,
        )
        .unwrap();
        assert_eq!(link_format(&root), LinkFormat::Shortest);
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(root.join(".nixe/config.json"), r#"{"schemaVersion":2}"#).unwrap();
        assert_eq!(link_format(&root), LinkFormat::Shortest);
    }
}
