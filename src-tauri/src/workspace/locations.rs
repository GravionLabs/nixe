//! The location variables (`$Home`, `$Documents`, `$OneDrive`, `$iCloud` and the user's own): what
//! they stand for on this device, how a path written with one resolves and which of them a folder
//! can be stored with.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::slashes;

/// The platform a [`Locations`] is detected for; injected so every branch is testable anywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    Windows,
    MacOs,
    Other,
}

impl Platform {
    pub const CURRENT: Platform = if cfg!(windows) {
        Platform::Windows
    } else if cfg!(target_os = "macos") {
        Platform::MacOs
    } else {
        Platform::Other
    };
}

/// Why a leading `$Name` has no folder on this device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unresolved {
    /// The variable is unknown, or has no folder here (Linux has no `$OneDrive`).
    NoValue(String),
    /// Several folders fit (several OneDrive accounts): the user picks one of `candidates`.
    NeedsChoice {
        name: String,
        candidates: Vec<String>,
    },
}

impl std::fmt::Display for Unresolved {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Unresolved::NoValue(name) => {
                write!(f, "the variable ${name} has no value on this device")
            }
            Unresolved::NeedsChoice { name, candidates } => write!(
                f,
                "the variable ${name} needs a choice on this device: {}",
                candidates.join(", ")
            ),
        }
    }
}

/// The folders the built-in location variables stand for on this device.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Locations {
    pub home: Option<PathBuf>,
    pub documents: Option<PathBuf>,
    /// The OneDrive folder when there is exactly one (or the user chose one).
    pub onedrive: Option<PathBuf>,
    /// Several OneDrive folders and no choice yet: the candidates.
    pub onedrive_candidates: Vec<PathBuf>,
    pub icloud: Option<PathBuf>,
    /// The variables the user defined on this device (#495), by name.
    pub own: BTreeMap<String, PathBuf>,
}

/// Names of the built-in variables; an own variable cannot take one of them.
pub const BUILTIN_VARIABLES: [&str; 4] = ["Home", "Documents", "OneDrive", "iCloud"];

/// File of the own variables of this device inside the app data directory, next to `settings.json`.
/// It is never part of a workspace or a vault.
pub const LOCATIONS_FILE: &str = "locations.json";

/// What `locations.json` holds.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OwnLocations {
    /// Own variable names and their absolute folders.
    #[serde(default)]
    pub variables: BTreeMap<String, String>,
    /// The OneDrive folder picked among several accounts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub onedrive: Option<String>,
}

impl OwnLocations {
    /// The file of `dir`; missing or damaged text gives no variables.
    pub fn load(dir: &Path) -> OwnLocations {
        fs::read_to_string(dir.join(LOCATIONS_FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    /// Atomically writes the file into `dir`.
    pub fn save(&self, dir: &Path) -> Result<(), String> {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let target = dir.join(LOCATIONS_FILE);
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        crate::write::write_atomic(&target, json.as_bytes())
            .map_err(|e| format!("{}: {e}", target.display()))
    }

    /// Defines or changes the variable `name` as the folder `path`, and drops `previous` (a
    /// rename). The name is letters, digits and `_` and no built-in name (any case); the folder is
    /// an existing absolute one. Nothing changes on an error.
    pub fn set(&mut self, name: &str, path: &str, previous: Option<&str>) -> Result<(), String> {
        let name = name.trim();
        let path = path.trim();
        if name.is_empty() || !name.chars().all(|c| c.is_alphanumeric() || c == '_') {
            return Err(format!(
                "\"{name}\" is no variable name: use letters, digits and _"
            ));
        }
        if BUILTIN_VARIABLES
            .iter()
            .any(|b| b.eq_ignore_ascii_case(name))
        {
            return Err(format!(
                "${name} is a built-in variable and cannot be redefined"
            ));
        }
        if previous != Some(name) && self.variables.contains_key(name) {
            return Err(format!("${name} exists already"));
        }
        let folder = Path::new(path);
        if !folder.is_absolute() {
            return Err(format!("\"{path}\" is not an absolute path"));
        }
        if !folder.is_dir() {
            return Err(format!("\"{path}\" is not an existing folder"));
        }
        if let Some(previous) = previous {
            self.variables.remove(previous);
        }
        self.variables.insert(name.to_string(), path.to_string());
        Ok(())
    }

    /// Forgets the variable `name`; whether there was one.
    pub fn remove(&mut self, name: &str) -> bool {
        self.variables.remove(name).is_some()
    }
}

impl Locations {
    /// Adds the own variables and the OneDrive choice stored in the app data directory `dir`.
    pub fn with_own(mut self, dir: &Path) -> Locations {
        let own = OwnLocations::load(dir);
        self.own = own
            .variables
            .into_iter()
            .filter(|(name, _)| {
                !BUILTIN_VARIABLES
                    .iter()
                    .any(|b| b.eq_ignore_ascii_case(name))
            })
            .map(|(name, path)| (name, PathBuf::from(path)))
            .collect();
        if let Some(choice) = own.onedrive {
            self.choose_onedrive(Path::new(&choice));
        }
        self
    }

    /// Without a running app (command line, MCP): the home folder from the environment, the
    /// documents folder below it.
    pub fn from_env() -> Locations {
        let home = ["HOME", "USERPROFILE"]
            .iter()
            .filter_map(std::env::var_os)
            .find(|v| !v.is_empty())
            .map(PathBuf::from);
        let onedrive_env = std::env::var_os("OneDrive")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);
        let documents = home.as_ref().map(|h| h.join("Documents"));
        Locations {
            documents,
            ..Locations::with_cloud(Platform::CURRENT, home, onedrive_env, &list_dirs)
        }
    }

    /// From the Tauri path API.
    pub fn from_app<R: tauri::Runtime>(app: &impl tauri::Manager<R>) -> Locations {
        let paths = app.path();
        let onedrive_env = std::env::var_os("OneDrive")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);
        let loc = Locations {
            documents: paths.document_dir().ok(),
            ..Locations::with_cloud(
                Platform::CURRENT,
                paths.home_dir().ok(),
                onedrive_env,
                &list_dirs,
            )
        };
        match paths.app_data_dir() {
            Ok(dir) => loc.with_own(&dir),
            Err(_) => loc,
        }
    }

    /// `home`, `$OneDrive` and `$iCloud` for `platform` from an injected environment: the value of
    /// the `OneDrive` variable (Windows) and a directory listing (macOS), so a test reads nothing
    /// of the real device. `documents` stays unset.
    pub fn with_cloud(
        platform: Platform,
        home: Option<PathBuf>,
        onedrive_env: Option<PathBuf>,
        list: &dyn Fn(&Path) -> Vec<PathBuf>,
    ) -> Locations {
        let mut loc = Locations {
            home: home.clone(),
            ..Locations::default()
        };
        match (platform, &home) {
            (Platform::Windows, _) => loc.onedrive = onedrive_env,
            (Platform::MacOs, Some(home)) => {
                let mut found: Vec<PathBuf> = list(&home.join("Library/CloudStorage"))
                    .into_iter()
                    .filter(|p| {
                        p.file_name()
                            .is_some_and(|n| n.to_string_lossy().starts_with("OneDrive-"))
                    })
                    .collect();
                found.sort();
                if found.len() == 1 {
                    loc.onedrive = found.pop();
                } else {
                    loc.onedrive_candidates = found;
                }
                loc.icloud = Some(home.join("Library/Mobile Documents/com~apple~CloudDocs"));
            }
            _ => {}
        }
        loc
    }

    /// Settles `$OneDrive` with the folder the user picked among the candidates (stored per
    /// device, #495). A folder that is no candidate is ignored.
    pub fn choose_onedrive(&mut self, choice: &Path) {
        if self.onedrive_candidates.iter().any(|c| c == choice) {
            self.onedrive = Some(choice.to_path_buf());
            self.onedrive_candidates.clear();
        }
    }

    fn get(&self, name: &str) -> Result<&Path, Unresolved> {
        let none = || Unresolved::NoValue(name.to_string());
        match name {
            "Home" => self.home.as_deref().ok_or_else(none),
            "Documents" => self.documents.as_deref().ok_or_else(none),
            "iCloud" => self.icloud.as_deref().ok_or_else(none),
            "OneDrive" => match self.onedrive.as_deref() {
                Some(p) => Ok(p),
                None if self.onedrive_candidates.len() > 1 => Err(Unresolved::NeedsChoice {
                    name: name.to_string(),
                    candidates: self
                        .onedrive_candidates
                        .iter()
                        .map(|c| slashes(c))
                        .collect(),
                }),
                None => Err(none()),
            },
            _ => self.own.get(name).map(PathBuf::as_path).ok_or_else(none),
        }
    }

    /// Resolves a path written with a leading `$Name`: `$Home/x` becomes the home folder of this
    /// device plus `x`; `$$name` is the literal `$name`. A `$` anywhere else, or a `$` that no
    /// name follows, is literal. A path that does not start with `$` is returned as it is. The
    /// error says whether the variable has no value here or needs a choice among candidates.
    pub fn resolve(&self, template: &str) -> Result<String, Unresolved> {
        let Some(rest) = template.strip_prefix('$') else {
            return Ok(template.to_string());
        };
        if rest.starts_with('$') {
            return Ok(rest.to_string());
        }
        let end = rest.find(['/', '\\']).unwrap_or(rest.len());
        let (name, tail) = rest.split_at(end);
        if name.is_empty() || !name.chars().all(|c| c.is_alphanumeric() || c == '_') {
            return Ok(template.to_string());
        }
        let base = self.get(name)?;
        let tail = tail.trim_start_matches(['/', '\\']);
        Ok(if tail.is_empty() {
            slashes(base)
        } else {
            slashes(&base.join(tail))
        })
    }
}

/// A way to store a folder as `$Name/rest` (#498).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VariableChoice {
    /// The variable without `$`.
    pub name: String,
    /// The path as it would be stored: `$Name/rest`, or `$Name` for the folder itself.
    pub template: String,
    /// The absolute path it resolves to on this device, forward slashes.
    pub resolved: String,
}

impl Locations {
    /// The variables whose folder contains `path` (or is `path`), the deepest folder first, each
    /// with the template it would store. Empty for a folder elsewhere, which stays an absolute
    /// path. Variables without a value on this device are not offered.
    pub fn choices_for(&self, path: &Path) -> Vec<VariableChoice> {
        let canon = |p: &Path| dunce::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let target = canon(path);
        let mut names: Vec<&str> = BUILTIN_VARIABLES.to_vec();
        names.extend(self.own.keys().map(String::as_str));
        let mut found: Vec<(usize, VariableChoice)> = names
            .into_iter()
            .filter_map(|name| {
                let base = canon(self.get(name).ok()?);
                let rest = target.strip_prefix(&base).ok()?;
                let rest = slashes(rest);
                let template = if rest.is_empty() {
                    format!("${name}")
                } else {
                    format!("${name}/{rest}")
                };
                Some((
                    base.components().count(),
                    VariableChoice {
                        name: name.to_string(),
                        template,
                        resolved: slashes(&target),
                    },
                ))
            })
            .collect();
        found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.name.cmp(&b.1.name)));
        found.into_iter().map(|(_, c)| c).collect()
    }
}

/// The sub-directories of `dir`; empty when it cannot be read.
fn list_dirs(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests;
