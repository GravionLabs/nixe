//! The trust of agent scripts (ADR 0011 "Trust"): `scripts-trust.json` in the app data directory,
//! never in the vault, so a synced file cannot trust itself. Per canonical vault path and
//! vault-relative script path it holds the SHA-256 the user trusted, the granted tool entries and
//! whether a folder trigger was trusted (#299).

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};

/// The file of the trust store in the app data directory.
pub const TRUST_FILE: &str = "scripts-trust.json";
/// A store larger than this is not read: it is not one the app wrote.
const MAX_BYTES: u64 = 4 * 1024 * 1024;

/// The trust of one script.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub sha256: String,
    #[serde(default)]
    pub grants: Vec<String>,
    #[serde(default)]
    pub trigger: bool,
}

/// The whole store: vault path → script path → entry.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Store {
    #[serde(default)]
    pub vaults: BTreeMap<String, BTreeMap<String, Entry>>,
}

impl Store {
    pub fn entry(&self, vault: &str, file: &str) -> Option<&Entry> {
        self.vaults.get(vault)?.get(file)
    }

    pub fn set(&mut self, vault: &str, file: &str, entry: Entry) {
        self.vaults
            .entry(vault.to_owned())
            .or_default()
            .insert(file.to_owned(), entry);
    }
}

/// Reads the store of `dir`; a missing file is an empty store. A damaged file is an error, so that
/// a write does not drop the trust it held.
pub fn read(dir: &Path) -> Result<Store, String> {
    let path = dir.join(TRUST_FILE);
    match fs::metadata(&path) {
        Ok(m) if m.len() > MAX_BYTES => return Err(format!("{}: too large", path.display())),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Store::default()),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
}

/// Replaces the store of `dir` atomically (a temp file in the same folder, then a rename), as
/// `settings::write_settings` does.
pub fn write(dir: &Path, store: &Store) -> Result<(), String> {
    let content = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let target = dir.join(TRUST_FILE);
    let tmp = dir.join(format!(".{TRUST_FILE}.nixe-tmp"));
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&tmp, &target)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {e}", target.display())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn entry(sha: &str) -> Entry {
        Entry {
            sha256: sha.into(),
            grants: vec!["Bash(git status)".into()],
            trigger: false,
        }
    }

    #[test]
    fn a_missing_store_is_empty() {
        let dir = TestDir::new("nixe-trust-");
        assert_eq!(read(&dir).unwrap(), Store::default());
    }

    #[test]
    fn a_written_store_reads_back_and_leaves_no_temp_file() {
        let dir = TestDir::new("nixe-trust-");
        let mut store = Store::default();
        store.set("/v", ".agents/scripts/a.md", entry("ab"));
        write(&dir, &store).unwrap();
        assert_eq!(read(&dir).unwrap(), store);
        assert_eq!(
            read(&dir).unwrap().entry("/v", ".agents/scripts/a.md"),
            Some(&entry("ab"))
        );
        let names: Vec<_> = fs::read_dir(&*dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, [TRUST_FILE]);
    }

    #[test]
    fn a_damaged_store_is_an_error() {
        let dir = TestDir::new("nixe-trust-");
        fs::write(dir.join(TRUST_FILE), "{ not json").unwrap();
        assert!(read(&dir).unwrap_err().contains(TRUST_FILE));
    }
}
