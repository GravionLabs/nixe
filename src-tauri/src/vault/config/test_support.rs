//! The vault that the tests of the configuration share.

use std::fs;
use std::path::Path;

use serde_json::Value;

use super::SOURCE;
use crate::test_dir::TestDir;

pub(super) fn vault(name: &str, config: Option<&str>) -> TestDir {
    let root = TestDir::new(&format!("nixe-config-{name}-"));
    fs::create_dir_all(root.join(".nixe")).unwrap();
    if let Some(text) = config {
        fs::write(root.join(SOURCE), text).unwrap();
    }
    root
}

pub(super) fn on_disk(root: &Path) -> String {
    fs::read_to_string(root.join(SOURCE)).unwrap()
}

pub(super) fn read_json(root: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(root.join(SOURCE)).unwrap()).unwrap()
}

pub(super) fn keys(value: &Value) -> Vec<&str> {
    value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect()
}
