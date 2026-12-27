//! The bytes of `.nixe/config.json` as the module reads and writes them (#1993), pinned on a
//! fixture configuration of `schemas/fixtures/vault-config/`.

use std::fs;
use std::path::Path;

use super::{
    read_text, rename_roles, set_folder_role, set_inbox_convert, set_link_color, write_text, SOURCE,
};
use crate::test_dir::TestDir;

/// The fixture, read when the test runs, as `schema_tests.rs` reads the same folder.
fn fixture() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../schemas/fixtures/vault-config/valid/own-role.json");
    fs::read_to_string(path).unwrap()
}

/// The fixture after a write: pretty-printed, the keys in their order.
const PRETTY: &str = r#"{
  "schemaVersion": 1,
  "folders": {
    "exams": "Prüfungen",
    "recipes": {
      "path": "Rezepte",
      "description": "Recipes of the family",
      "icon": "pot"
    }
  },
  "unknownKey": {
    "kept": true
  }
}
"#;

const DEFAULTS: &str = r#"{
  "schemaVersion": 2,
  "folders": {},
  "files": {},
  "inbox": {
    "convert": true
  }
}
"#;

/// The file after every writer of one key has run.
const WRITTEN: &str = r#"{
  "schemaVersion": 1,
  "folders": {
    "exams": "Prüfungen",
    "recipes": {
      "path": "Küche/Rezepte",
      "description": "Recipes of the family",
      "icon": "pot"
    },
    "links": "Links"
  },
  "unknownKey": {
    "kept": true
  },
  "inbox": {
    "convert": false
  },
  "links": {
    "colors": {
      "Recipes": "red"
    }
  }
}
"#;

fn vault(fixture: &str) -> TestDir {
    let root = TestDir::new("nixe-config-format-");
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(root.join(SOURCE), fixture).unwrap();
    root
}

#[test]
fn the_file_is_read_and_written_byte_for_byte() {
    let fixture = fixture();
    let root = vault(&fixture);
    assert_eq!(read_text(&root).unwrap().text, fixture);
    write_text(&root, &fixture, Some(&fixture)).unwrap();
    assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), PRETTY);

    set_folder_role(&root, "Links", "links", None, false).unwrap();
    set_inbox_convert(&root, false).unwrap();
    set_link_color(&root, "Recipes", Some("red")).unwrap();
    rename_roles(&root, "Rezepte", "Küche/Rezepte").unwrap();
    assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), WRITTEN);
}

#[test]
fn the_defaults_without_a_file_are_byte_for_byte() {
    let root = TestDir::new("nixe-config-format-defaults-");
    assert_eq!(read_text(&root).unwrap().text, DEFAULTS);
}
