//! Vault profiles (ADR 0019, #1086): the built-in profiles of `src-tauri/profiles/`, embedded in
//! the binary, the user's own ones of `<app data>/profiles/` (#1241), those of confirmed Git
//! repositories (#1246, `remote`), and `apply`, which sets one up in a folder. A profile adds what the vault lacks and
//! never replaces or deletes anything: an existing folder, file, configuration entry or rules
//! section is kept. `.nixe/config.json` is written once, last, through the writer of `vault::config`.
//! The module starts no process and uses nothing desktop-only, so it is part of the iOS build.
//! Installing the skills of a profile is the caller's step.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{Read as _, Write as _};
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::config::{self, Entry, STANDARD_FOLDER_ROLES};

mod copy;
mod edit;
mod from_vault;
mod remote;
#[cfg_attr(
    mobile,
    expect(
        unused_imports,
        reason = "mobile has no command that deletes a profile"
    )
)]
pub use self::copy::{copy, delete, own, Own};
pub use self::edit::{read, validate, write};
pub use self::from_vault::{contents, save, Contents};
pub use self::remote::{
    add as add_repository, confirm as confirm_repository, discard as discard_repository,
    remove as remove_repository, repositories, update as update_repository, RepositoryInfo, Review,
    REPOSITORY_MISSING,
};

include!(concat!(env!("OUT_DIR"), "/profiles.rs"));
include!(concat!(env!("OUT_DIR"), "/skills.rs"));

/// The definition of a manifest; every one is validated against it when loaded.
const SCHEMA: &str = include_str!("../../../schemas/vault-profile.schema.json");

/// The markers of the core block of the rules file.
pub const CORE_START: &str = "<!-- vault-core:start -->";
pub const CORE_END: &str = "<!-- vault-core:end -->";
/// The heading under which the user writes the rules of the vault.
const OWN_HEADING: &str = "## Vault-specific rules";
/// The rules file of a new vault, and the import that makes Claude Code read it.
const AGENTS_FILE: &str = "AGENTS.md";
const CLAUDE_FILE: &str = "CLAUDE.md";
const IMPORT: &str = "@AGENTS.md";
/// The folder of the own profiles below the app data folder.
const OWN_FOLDER: &str = "profiles";
/// The largest manifest or asset of an own profile.
const OWN_FILE_LIMIT: u64 = 1024 * 1024;

/// A text per language; English is always there.
pub type Texts = BTreeMap<String, String>;

fn text_in<'a>(texts: &'a Texts, language: &str) -> &'a str {
    texts
        .get(language)
        .or_else(|| texts.get("en"))
        .map(String::as_str)
        .unwrap_or_default()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BelowIfPresent {
    role: String,
    path: Texts,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Role {
    path: Texts,
    description: Option<Texts>,
    below: Option<String>,
    below_if_present: Option<BelowIfPresent>,
}

#[derive(Debug, Clone, Deserialize)]
struct AssetFile {
    asset: String,
    name: Texts,
}

#[derive(Debug, Clone, Deserialize)]
struct Agents {
    asset: String,
    headings: Vec<String>,
}

/// `profile.json` as read; the maps stay JSON so the order of the roles is the manifest's.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    id: String,
    version: u32,
    name: Texts,
    description: Texts,
    languages: Vec<String>,
    roles: Map<String, Value>,
    #[serde(default)]
    files: Map<String, Value>,
    #[serde(default)]
    templates: Vec<AssetFile>,
    agents: Option<Agents>,
    welcome: Option<AssetFile>,
    #[serde(default)]
    skills: Vec<String>,
}

/// A loaded profile.
#[derive(Debug, Clone)]
pub struct Profile {
    pub id: String,
    pub version: u32,
    pub name: Texts,
    pub description: Texts,
    pub languages: Vec<String>,
    pub skills: Vec<String>,
    roles: Vec<(String, Role)>,
    files: Vec<(String, AssetFile)>,
    templates: Vec<AssetFile>,
    agents: Option<Agents>,
    welcome: Option<AssetFile>,
    /// The asset texts of an own or fetched profile by `<language>/<asset>`; `None`: a built-in one.
    own: Option<BTreeMap<String, String>>,
    /// Set for a profile of a Git repository; its id is `<repository>/<folder>`.
    fetched: Option<Fetched>,
}

/// What a profile of a Git repository has in addition (ADR 0020).
#[derive(Debug, Clone)]
struct Fetched {
    /// `<host>/<owner>/<repository>`.
    repository: String,
    /// The skills it names that are not of GravionLabs/nixe; they are not in `skills`.
    dropped_skills: Vec<String>,
}

/// Where a profile comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Embedded in the binary.
    Builtin,
    /// A folder of `<app data>/profiles/`.
    Own,
    /// A folder of a confirmed Git repository.
    Fetched,
}

/// An own or fetched profile that was left out: its folder and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fault {
    pub folder: PathBuf,
    pub reason: String,
}

impl std::fmt::Display for Fault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "left out the profile in {}: {}",
            self.folder.display(),
            self.reason
        )
    }
}

/// What the list of profiles shows: id, names, languages, skills and the source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    pub id: String,
    pub version: u32,
    pub name: Texts,
    pub description: Texts,
    pub languages: Vec<String>,
    pub skills: Vec<String>,
    pub source: Source,
    /// The repository of a fetched profile.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    /// The skills a fetched profile names that are not offered.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub dropped_skills: Vec<String>,
}

fn embedded(path: &str) -> Option<&'static str> {
    PROFILE_FILES
        .iter()
        .find(|(p, _)| *p == path)
        .map(|(_, text)| *text)
}

impl Profile {
    /// The text of an asset in `language` (`assets/<language>/<asset>`).
    fn asset(&self, language: &str, asset: &str) -> Result<&str, String> {
        match &self.own {
            Some(assets) => assets
                .get(&format!("{language}/{asset}"))
                .map(String::as_str),
            None => embedded(&format!("{}/assets/{language}/{asset}", self.id)),
        }
        .ok_or_else(|| format!("profile {}: asset {language}/{asset} is missing", self.id))
    }

    /// The language of the profile that is `wanted`, as the manifest writes it, else English.
    fn language(&self, wanted: &str) -> Option<&str> {
        self.languages
            .iter()
            .find(|l| l.eq_ignore_ascii_case(wanted))
            .map(String::as_str)
    }

    /// Every place of the manifest that names an asset (as a JSON path) with the asset.
    fn asset_uses(&self) -> Vec<(String, &str)> {
        let files = self
            .files
            .iter()
            .map(|(k, f)| (format!("files.{k}.asset"), f.asset.as_str()));
        let templates = self
            .templates
            .iter()
            .enumerate()
            .map(|(i, t)| (format!("templates.{i}.asset"), t.asset.as_str()));
        let welcome = self
            .welcome
            .iter()
            .map(|w| ("welcome.asset".to_string(), w.asset.as_str()));
        let agents = self
            .agents
            .iter()
            .map(|a| ("agents.asset".to_string(), a.asset.as_str()));
        files
            .chain(templates)
            .chain(welcome)
            .chain(agents)
            .collect()
    }

    /// Every asset the manifest names, each once.
    fn asset_names(&self) -> BTreeSet<&str> {
        self.asset_uses().into_iter().map(|(_, a)| a).collect()
    }

    pub fn info(&self) -> ProfileInfo {
        ProfileInfo {
            id: self.id.clone(),
            version: self.version,
            name: self.name.clone(),
            description: self.description.clone(),
            languages: self.languages.clone(),
            skills: self.skills.clone(),
            source: match (&self.fetched, &self.own) {
                (Some(_), _) => Source::Fetched,
                (None, Some(_)) => Source::Own,
                (None, None) => Source::Builtin,
            },
            repository: self.fetched.as_ref().map(|f| f.repository.clone()),
            dropped_skills: self
                .fetched
                .as_ref()
                .map(|f| f.dropped_skills.clone())
                .unwrap_or_default(),
        }
    }
}

/// The entries of a map of the manifest, in its order.
fn entries<T: serde::de::DeserializeOwned>(
    at: &str,
    map: Map<String, Value>,
) -> Result<Vec<(String, T)>, String> {
    map.into_iter()
        .map(|(k, v)| {
            Ok((
                k,
                serde_json::from_value(v).map_err(|e| format!("{at}: {e}"))?,
            ))
        })
        .collect()
}

/// A fault of a manifest at `path`, a JSON path (`roles.inbox`); `$` is the whole file.
fn fault_at(path: impl Into<String>, message: impl Into<String>) -> config::Fault {
    config::Fault {
        path: path.into(),
        message: message.into(),
    }
}

/// The place of a schema error as a JSON path; for an unknown key, the key itself.
fn schema_path(error: &jsonschema::ValidationError<'_>) -> String {
    let pointer = error.instance_path().to_string();
    let mut parts: Vec<String> = pointer
        .split('/')
        .skip(1)
        .map(|p| p.replace("~1", "/").replace("~0", "~"))
        .collect();
    if let jsonschema::error::ValidationErrorKind::AdditionalProperties { unexpected } =
        error.kind()
    {
        parts.extend(unexpected.first().cloned());
    }
    if parts.is_empty() {
        "$".to_string()
    } else {
        parts.join(".")
    }
}

/// Reads one manifest: valid against the schema, its id the folder's and none of `reserved`, an
/// own role with a description. A refusal lists the faults (at least one) with their places. The
/// assets are checked by the caller.
fn parse(
    folder: &str,
    text: &str,
    validator: &jsonschema::Validator,
    reserved: &[&str],
) -> Result<Profile, Vec<config::Fault>> {
    let whole = |message: String| vec![fault_at("$", message)];
    let json: Value = serde_json::from_str(text).map_err(|e| whole(e.to_string()))?;
    let faults: Vec<config::Fault> = validator
        .iter_errors(&json)
        .map(|error| {
            fault_at(
                schema_path(&error),
                format!("{} ({})", error, error.instance_path()),
            )
        })
        .collect();
    if !faults.is_empty() {
        return Err(faults);
    }
    let manifest: Manifest = serde_json::from_value(json).map_err(|e| whole(e.to_string()))?;
    if reserved.contains(&manifest.id.as_str()) {
        return Err(vec![fault_at(
            "id",
            format!("the id {} is reserved by a built-in profile", manifest.id),
        )]);
    }
    if manifest.id != folder {
        return Err(vec![fault_at(
            "id",
            format!("the id is {}, not the name of the folder", manifest.id),
        )]);
    }
    let roles: Vec<(String, Role)> =
        entries("roles", manifest.roles).map_err(|e| vec![fault_at("roles", e)])?;
    let faults: Vec<config::Fault> = roles
        .iter()
        .filter(|(key, role)| {
            !STANDARD_FOLDER_ROLES.contains(&key.as_str()) && role.description.is_none()
        })
        .map(|(key, _)| {
            fault_at(
                format!("roles.{key}"),
                format!("the own role {key} needs a description"),
            )
        })
        .collect();
    if !faults.is_empty() {
        return Err(faults);
    }
    Ok(Profile {
        id: manifest.id,
        version: manifest.version,
        name: manifest.name,
        description: manifest.description,
        languages: manifest.languages,
        skills: manifest.skills,
        roles,
        files: entries("files", manifest.files).map_err(|e| vec![fault_at("files", e)])?,
        templates: manifest.templates,
        agents: manifest.agents,
        welcome: manifest.welcome,
        own: None,
        fetched: None,
    })
}

/// Reads one built-in manifest: [`parse`], and every asset there in every language it names.
fn load(folder: &str, text: &str, validator: &jsonschema::Validator) -> Result<Profile, String> {
    let profile = parse(folder, text, validator, &[])
        .map_err(|f| format!("profile {folder}: {}", f[0].message))?;
    for language in &profile.languages {
        for asset in profile.asset_names() {
            profile.asset(language, asset)?;
        }
    }
    Ok(profile)
}

/// The text of the file `path` (with forward slashes) of the own profile in `folder`. Every part
/// of the path is a plain name (the schema alone does not keep `..` out) and no symlink; the file
/// is UTF-8 and at most [`OWN_FILE_LIMIT`] bytes.
fn own_file(folder: &Path, path: &str) -> Result<String, String> {
    let mut full = folder.to_path_buf();
    let mut meta = None;
    for part in path.split('/').filter(|p| !p.is_empty() && *p != ".") {
        // `..`, and on Windows a `\` or a drive prefix, would leave the folder.
        let mut components = Path::new(part).components();
        if !matches!(
            (components.next(), components.next()),
            (Some(Component::Normal(name)), None) if name == part
        ) {
            return Err(format!("{path}: the path leaves the profile folder"));
        }
        full.push(part);
        let found = fs::symlink_metadata(&full).map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => format!("{path} is missing"),
            _ => format!("{path}: {e}"),
        })?;
        if found.file_type().is_symlink() {
            return Err(format!("{path}: a symlink is not read"));
        }
        meta = Some(found);
    }
    if !meta.is_some_and(|m| m.is_file()) {
        return Err(format!("{path} is not a file"));
    }
    let mut bytes = Vec::new();
    fs::File::open(&full)
        .and_then(|f| f.take(OWN_FILE_LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("{path}: {e}"))?;
    if bytes.len() as u64 > OWN_FILE_LIMIT {
        return Err(format!("{path} is larger than 1 MiB"));
    }
    String::from_utf8(bytes).map_err(|_| format!("{path} is not UTF-8"))
}

/// Reads the own profile in `folder` with its assets.
fn load_own(
    folder: &Path,
    validator: &jsonschema::Validator,
    reserved: &[&str],
) -> Result<Profile, String> {
    let meta = fs::symlink_metadata(folder).map_err(|e| e.to_string())?;
    if meta.file_type().is_symlink() {
        return Err("a symlink is not read".to_string());
    }
    let name = folder
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("the folder name is not UTF-8")?;
    let text = own_file(folder, "profile.json")?;
    let mut profile = parse(name, &text, validator, reserved).map_err(|f| f[0].message.clone())?;
    let mut assets = BTreeMap::new();
    for language in &profile.languages {
        for asset in profile.asset_names() {
            let text = own_file(folder, &format!("assets/{language}/{asset}"))?;
            assets.insert(format!("{language}/{asset}"), text);
        }
    }
    profile.own = Some(assets);
    Ok(profile)
}

fn validator() -> Result<jsonschema::Validator, String> {
    let schema: Value = serde_json::from_str(SCHEMA).map_err(|e| e.to_string())?;
    jsonschema::validator_for(&schema).map_err(|e| e.to_string())
}

/// The own profiles of `<app data>/profiles/` by id, and the faulty ones. Read at every call; a
/// missing folder (or no app data folder) has none. Files and hidden folders there are ignored.
fn own_profiles(app_data: Option<&Path>) -> Result<(Vec<Profile>, Vec<Fault>), String> {
    let (mut profiles, mut faults) = (Vec::new(), Vec::new());
    let Some(base) = app_data.map(|d| d.join(OWN_FOLDER)) else {
        return Ok((profiles, faults));
    };
    let listing = fs::read_dir(&base).and_then(|d| d.collect::<Result<Vec<_>, _>>());
    let mut folders: Vec<PathBuf> = match listing {
        Ok(entries) => entries
            .into_iter()
            .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
            .filter(|e| !e.file_type().is_ok_and(|t| t.is_file()))
            .map(|e| e.path())
            .collect(),
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                faults.push(Fault {
                    folder: base,
                    reason: e.to_string(),
                });
            }
            return Ok((profiles, faults));
        }
    };
    if folders.is_empty() {
        return Ok((profiles, faults));
    }
    folders.sort();
    let validator = validator()?;
    let reserved: Vec<&str> = builtin()?.iter().map(|p| p.id.as_str()).collect();
    for folder in folders {
        match load_own(&folder, &validator, &reserved) {
            Ok(profile) => profiles.push(profile),
            Err(reason) => faults.push(Fault { folder, reason }),
        }
    }
    Ok((profiles, faults))
}

fn load_builtin() -> Result<Vec<Profile>, String> {
    let validator = validator()?;
    embedded("_core/AGENTS-core.md").ok_or("the core block _core/AGENTS-core.md is missing")?;
    PROFILE_FILES
        .iter()
        .filter_map(|(path, text)| Some((path.strip_suffix("/profile.json")?, *text)))
        .filter(|(folder, _)| !folder.contains('/'))
        .map(|(folder, text)| load(folder, text, &validator))
        .collect()
}

/// The built-in profiles, loaded and validated once.
pub fn builtin() -> Result<&'static [Profile], String> {
    static PROFILES: OnceLock<Result<Vec<Profile>, String>> = OnceLock::new();
    PROFILES
        .get_or_init(load_builtin)
        .as_ref()
        .map(Vec::as_slice)
        .map_err(Clone::clone)
}

/// The built-in profiles, then the own ones of the app data folder by id, then those of the
/// confirmed repositories, and the faults of the ones that were left out.
pub fn list(app_data: Option<&Path>) -> Result<(Vec<ProfileInfo>, Vec<Fault>), String> {
    let (own, mut faults) = own_profiles(app_data)?;
    let (fetched, refused) = remote::profiles(app_data);
    faults.extend(refused);
    let all = builtin()?.iter().chain(&own).chain(&fetched);
    Ok((all.map(Profile::info).collect(), faults))
}

/// The profile `id`: a built-in one, else an own one of the app data folder; an id with a `/` is
/// one of a confirmed repository and never anything else.
pub fn find(app_data: Option<&Path>, id: &str) -> Result<Cow<'static, Profile>, String> {
    if id.contains('/') {
        return remote::find(app_data, id).map(Cow::Owned);
    }
    if let Some(profile) = builtin()?.iter().find(|p| p.id == id) {
        return Ok(Cow::Borrowed(profile));
    }
    let (own, faults) = own_profiles(app_data)?;
    if let Some(profile) = own.into_iter().find(|p| p.id == id) {
        return Ok(Cow::Owned(profile));
    }
    let fault = faults
        .iter()
        .find(|f| f.folder.file_name().is_some_and(|n| n == id));
    Err(match fault {
        Some(fault) => format!("unknown profile: {id}; {fault}"),
        None => format!("unknown profile: {id}"),
    })
}

/// Applies the profiles `ids` one after the other to the folder `root` (ADR 0019: profiles combine
/// by being applied in turn) and returns one report per profile. Every id is looked up first, so an
/// unknown one refuses before anything is written. `dry_run` writes nothing; every profile is then
/// planned against the folder as it is, so a path that an earlier profile would create shows as
/// created again in a later one.
pub fn apply_all(
    app_data: Option<&Path>,
    ids: &[String],
    language: Option<&str>,
    root: &Path,
    dry_run: bool,
) -> Result<Vec<Report>, String> {
    if ids.is_empty() {
        return Err("no profile chosen".to_string());
    }
    let profiles = ids
        .iter()
        .map(|id| find(app_data, id))
        .collect::<Result<Vec<_>, _>>()?;
    profiles
        .into_iter()
        .map(|p| apply_with(&p, language, root, dry_run))
        .collect()
}

/// What `apply` did with a path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    /// It did not exist and was created.
    Created,
    /// It existed and was left as it was.
    Kept,
    /// It existed and something was added to it: only the rules file and `.nixe/config.json`,
    /// which are merged into, never replaced.
    Updated,
}

/// One path of the report: vault-relative, a folder with a trailing `/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    pub path: String,
    pub status: Status,
}

/// The report of `apply`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Report {
    pub profile: String,
    pub version: u32,
    /// The language of the vault after the apply.
    pub language: String,
    pub paths: Vec<Change>,
    /// The welcome note of the profile (vault-relative), when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub welcome: Option<String>,
    /// The repository of a fetched profile.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    /// The rules text of a fetched profile in the language of the vault, for the user to read
    /// before it is written (ADR 0020).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rules: Option<String>,
    /// What the user should know: a fallback to English, a kept entry, the rules file in use.
    pub notices: Vec<String>,
}

impl Report {
    pub fn status(&self, path: &str) -> Option<Status> {
        self.paths.iter().find(|c| c.path == path).map(|c| c.status)
    }
}

/// `parent/name`; `.` and an empty parent are the vault root.
fn join(parent: &str, name: &str) -> String {
    match (parent, name) {
        ("" | ".", _) => name.to_string(),
        (_, "." | "") => parent.to_string(),
        _ => format!("{parent}/{name}"),
    }
}

/// The path of a `folders` or `files` entry, checked to lie inside the vault.
fn entry_path(value: &Value) -> Option<String> {
    let entry = Entry::from_value(value)?;
    match config::vault_path(&entry.path) {
        Ok(Some(path)) => Some(path),
        Ok(None) => Some(".".into()),
        Err(()) => None,
    }
}

/// A section of the configuration that must be an object; a missing one is created empty.
fn section<'a>(
    json: &'a mut Map<String, Value>,
    key: &str,
) -> Result<&'a mut Map<String, Value>, String> {
    json.entry(key)
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| {
            format!(
                "{}: {key} is not an object; nothing changed",
                config::SOURCE
            )
        })
}

/// A vault-relative path of the profile, refused when it leaves the vault.
fn inside(path: &str) -> Result<String, String> {
    match config::vault_path(path) {
        Ok(Some(p)) => Ok(p),
        Ok(None) => Ok(".".into()),
        Err(()) => Err(format!("{path} is outside the vault; nothing changed")),
    }
}

/// A file `apply` writes unless it exists.
struct NewFile<'a> {
    path: String,
    text: &'a str,
}

/// The rules file after the apply: the text to write when it changed.
struct Rules {
    file: &'static str,
    text: Option<String>,
    status: Status,
    import: Option<Status>,
}

/// Applies `profile` to the vault `root` in `language` (`None`: the vault's, else English).
///
/// It merges the roles, file roles and the template folder into `.nixe/config.json` (an existing
/// entry is kept, a missing one added) and records the profile under `profiles`; it creates the
/// folders of the roles, copies the templates and the profile files, and writes the rules file:
/// the core block between [`CORE_START`] and [`CORE_END`], then the profile section unless one of
/// its headings exists. Every check runs before the first write: another language than the
/// vault's, a role on the folder of another role (so `attachments` never shares the inbox), a
/// path outside the vault, a file where a folder belongs. No existing file is replaced.
pub fn apply(profile: &Profile, language: Option<&str>, root: &Path) -> Result<Report, String> {
    apply_with(profile, language, root, false)
}

/// What `apply` would do, with the same checks and the same report; writes nothing.
pub fn preview(profile: &Profile, language: Option<&str>, root: &Path) -> Result<Report, String> {
    apply_with(profile, language, root, true)
}

fn apply_with(
    profile: &Profile,
    language: Option<&str>,
    root: &Path,
    dry_run: bool,
) -> Result<Report, String> {
    let config_existed = root.join(config::SOURCE).is_file();
    let mut json = config::load_for_write(root)?;
    let before = json.clone();
    let mut notices = Vec::new();

    // One vault has one language: another one is refused before anything is written.
    let current = json
        .get("language")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string);
    let asked = language
        .map(|l| l.trim().to_lowercase())
        .filter(|l| !l.is_empty());
    if let (Some(current), Some(asked)) = (&current, &asked) {
        if !current.eq_ignore_ascii_case(asked) {
            return Err(format!(
                "refused, nothing changed: the vault's language is {current}, not {asked}; all profiles of a vault share one language"
            ));
        }
    }
    let language = current
        .clone()
        .or(asked)
        .unwrap_or_else(|| "en".to_string());
    let lang = match profile.language(&language) {
        Some(lang) => lang.to_string(),
        None => {
            notices.push(format!(
                "The profile {} has no names for the language {language}: English folder names and templates are used, notes are written in {language}.",
                profile.id
            ));
            "en".to_string()
        }
    };

    if json.is_empty() {
        json.insert("schemaVersion".into(), config::SCHEMA_VERSION.into());
    }
    if current.is_none() {
        json.insert("language".into(), Value::String(language.clone()));
    }

    // Folder roles: an existing role is kept; a new one may not share the folder of another role.
    let folders = section(&mut json, "folders")?;
    let mut role_paths: Vec<String> = Vec::new();
    for (key, role) in &profile.roles {
        if let Some(value) = folders.get(key) {
            let path = entry_path(value).ok_or_else(|| {
                format!(
                    "{}: folders.{key} is invalid; nothing changed",
                    config::SOURCE
                )
            })?;
            notices.push(format!(
                "kept folders.{key} of the existing configuration ({path})"
            ));
            role_paths.push(path);
            continue;
        }
        let name = text_in(&role.path, &lang);
        let parent = |role: &str| folders.get(role).and_then(entry_path);
        let path = if let Some(below) = &role.below {
            join(&parent(below).unwrap_or_default(), name)
        } else if let Some(bip) = &role.below_if_present {
            match parent(&bip.role) {
                Some(p) => join(&p, text_in(&bip.path, &lang)),
                None => name.to_string(),
            }
        } else {
            name.to_string()
        };
        let path = inside(&path)?;
        let taken = folders
            .iter()
            .find(|(_, v)| entry_path(v).as_deref() == Some(path.as_str()));
        if let Some((other, _)) = taken {
            let pair = [other.as_str(), key.as_str()];
            return Err(
                if pair.contains(&"inbox") && pair.contains(&"attachments") {
                    "refused, nothing changed: the role attachments cannot share the folder of the role inbox (the import empties the inbox)".to_string()
                } else {
                    format!("refused, nothing changed: the folder {path} has the role {other} already; one role per folder (role {key})")
                },
            );
        }
        let value = match &role.description {
            Some(d) => serde_json::json!({ "path": path, "description": text_in(d, &lang) }),
            None => Value::String(path.clone()),
        };
        folders.insert(key.clone(), value);
        role_paths.push(path);
    }
    let templates_role = folders.get("templates").and_then(entry_path);

    // File roles. An older school vault names its profile `files.profile`: it is used, no second key.
    let files = section(&mut json, "files")?;
    let mut new_files: Vec<NewFile> = Vec::new();
    for (key, file) in &profile.files {
        let path = if let Some(value) = files.get(key) {
            let path = entry_path(value).ok_or_else(|| {
                format!(
                    "{}: files.{key} is invalid; nothing changed",
                    config::SOURCE
                )
            })?;
            notices.push(format!(
                "kept files.{key} of the existing configuration ({path})"
            ));
            path
        } else if let Some(old) = (key == "school-profile")
            .then(|| files.get("profile").and_then(entry_path))
            .flatten()
        {
            notices.push(format!(
                "kept files.profile of the existing configuration as the school profile ({old})"
            ));
            old
        } else {
            let path = inside(text_in(&file.name, &lang))?;
            files.insert(key.clone(), Value::String(path.clone()));
            path
        };
        new_files.push(NewFile {
            path,
            text: profile.asset(&lang, &file.asset)?,
        });
    }
    if files.is_empty() && !before.contains_key("files") {
        json.shift_remove("files");
    }

    // The template folder: `templates.folder`, set to the folder of the role when missing.
    let template_folder = {
        let templates = section(&mut json, "templates")?;
        match templates.get("folder").and_then(Value::as_str) {
            Some(folder) => Some(inside(folder)?),
            None => {
                if let Some(path) = &templates_role {
                    templates.insert("folder".into(), Value::String(path.clone()));
                }
                templates_role.clone()
            }
        }
    };
    if json
        .get("templates")
        .and_then(Value::as_object)
        .is_some_and(Map::is_empty)
        && !before.contains_key("templates")
    {
        json.shift_remove("templates");
    }
    let mut folders_to_make = role_paths;
    if !profile.templates.is_empty() {
        let folder = template_folder.clone().ok_or_else(|| {
            format!(
                "the profile {} has templates but the vault has no template folder",
                profile.id
            )
        })?;
        if !folders_to_make.contains(&folder) {
            folders_to_make.push(folder.clone());
        }
        for template in &profile.templates {
            let path = inside(&join(&folder, text_in(&template.name, &lang)))?;
            new_files.push(NewFile {
                path,
                text: profile.asset(&lang, &template.asset)?,
            });
        }
    }
    // The welcome note is not written here: only a new vault has one (`write_welcome`).
    let welcome_path = match &profile.welcome {
        Some(welcome) => Some(inside(text_in(&welcome.name, &lang))?),
        None => None,
    };

    // The applied profile and its version; a newer one recorded already stays.
    let profiles = section(&mut json, "profiles")?;
    let recorded = profiles.get(&profile.id).and_then(Value::as_u64);
    if recorded.is_none_or(|v| v < u64::from(profile.version)) {
        profiles.insert(profile.id.clone(), Value::from(profile.version));
    }

    let rules = rules_file(profile, &lang, root, &mut notices)?;

    // Every check is done; a path that exists as the wrong kind is the last one.
    folders_to_make.retain(|f| f != ".");
    for folder in &folders_to_make {
        if root.join(folder).exists() && !root.join(folder).is_dir() {
            return Err(format!(
                "refused, nothing changed: {folder} is a file, not a folder"
            ));
        }
    }
    for file in &new_files {
        if root.join(&file.path).is_dir() {
            return Err(format!(
                "refused, nothing changed: {} is a folder, not a file",
                file.path
            ));
        }
    }

    let mut paths = Vec::new();
    for folder in &folders_to_make {
        let full = root.join(folder);
        let status = if full.is_dir() {
            Status::Kept
        } else {
            if !dry_run {
                fs::create_dir_all(&full).map_err(|e| format!("{folder}: {e}"))?;
            }
            Status::Created
        };
        paths.push(Change {
            path: format!("{folder}/"),
            status,
        });
    }
    for file in &new_files {
        let status = if dry_run {
            if root.join(&file.path).exists() {
                Status::Kept
            } else {
                Status::Created
            }
        } else {
            create_file(root, &file.path, file.text)?
        };
        if status == Status::Kept {
            let same = fs::read_to_string(root.join(&file.path))
                .is_ok_and(|t| t.replace("\r\n", "\n") == file.text.replace("\r\n", "\n"));
            if !same {
                notices.push(format!("{} exists with other content; kept", file.path));
            }
        }
        paths.push(Change {
            path: file.path.clone(),
            status,
        });
    }
    if let Some(text) = rules.text.as_ref().filter(|_| !dry_run) {
        crate::write::write_text_file(root, &root.join(rules.file), text)?;
    }
    paths.push(Change {
        path: rules.file.to_string(),
        status: rules.status,
    });
    if let Some(status) = rules.import {
        if status == Status::Created && !dry_run {
            create_file(root, CLAUDE_FILE, "@AGENTS.md\n")?;
        }
        paths.push(Change {
            path: CLAUDE_FILE.to_string(),
            status,
        });
    }

    let status = if json == before {
        Status::Kept
    } else {
        if !dry_run {
            config::write_merged(root, json)?;
        }
        if config_existed {
            Status::Updated
        } else {
            Status::Created
        }
    };
    paths.push(Change {
        path: config::SOURCE.to_string(),
        status,
    });
    let fetched_rules = match (&profile.fetched, &profile.agents) {
        (Some(_), Some(agents)) => Some(profile.asset(&lang, &agents.asset)?.to_string()),
        _ => None,
    };
    Ok(Report {
        repository: profile.fetched.as_ref().map(|f| f.repository.clone()),
        rules: fetched_rules,
        profile: profile.id.clone(),
        version: profile.version,
        language,
        paths,
        welcome: welcome_path,
        notices,
    })
}

/// What the welcome note says about the skills of the profiles.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SkillsNote {
    /// The skills are installed now; nothing to add.
    Installing,
    /// Declined: the note says how to install them later.
    Later,
    /// No install on this device (iOS): the note says to install them from a computer.
    Computer,
}

impl SkillsNote {
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        match value {
            None | Some("installing") => Ok(Self::Installing),
            Some("later") => Ok(Self::Later),
            Some("computer") => Ok(Self::Computer),
            Some(other) => Err(format!("unknown skills note “{other}”")),
        }
    }
}

/// The skills of the profiles `ids`, each once, in the order of the profiles.
pub fn skills_of(app_data: Option<&Path>, ids: &[String]) -> Result<Vec<String>, String> {
    let mut skills: Vec<String> = Vec::new();
    for id in ids {
        for skill in &find(app_data, id)?.skills {
            if !skills.contains(skill) {
                skills.push(skill.clone());
            }
        }
    }
    Ok(skills)
}

/// Demotes every heading of `text` by one level and drops a first `# ` title line.
fn demoted(text: &str) -> String {
    let mut lines = Vec::new();
    let mut in_code = false;
    let mut dropped = false;
    for line in text.lines() {
        if line.starts_with("```") {
            in_code = !in_code;
        }
        if !in_code && line.starts_with('#') {
            if !dropped && line.starts_with("# ") {
                dropped = true;
                continue;
            }
            lines.push(format!("#{line}"));
        } else {
            lines.push(line.to_string());
        }
    }
    lines.join("\n").trim().to_string()
}

fn skills_section(language: &str, note: SkillsNote, skills: &[String]) -> Option<String> {
    let de = language.eq_ignore_ascii_case("de");
    match note {
        SkillsNote::Installing => None,
        SkillsNote::Later => {
            let command = format!(
                "npx skills add GravionLabs/nixe --skill {} -y",
                skills.join(" ")
            );
            Some(if de {
                format!("## Skills\n\nDie Skills dieses Vaults sind noch nicht installiert. Installiere sie später in einem Terminal im Vault-Ordner:\n\n```sh\n{command}\n```\n")
            } else {
                format!("## Skills\n\nThe skills of this vault are not installed yet. Install them later in a terminal in the vault folder:\n\n```sh\n{command}\n```\n")
            })
        }
        SkillsNote::Computer => Some(if de {
            "## Skills\n\nDie Skills werden von einem Computer aus installiert: Öffne diesen Vault dort in Nixe und installiere sie im Terminal.\n".to_string()
        } else {
            "## Skills\n\nThe skills are installed from a computer: open this vault in Nixe there and install them in its terminal.\n".to_string()
        }),
    }
}

/// The welcome note of a new vault (#1100), from the reports of `apply_all`: one profile, its
/// note; several, one note with a section for each profile. `note` adds the section about the
/// skills. The path is added to the report of the first profile that has a note, so a dry run
/// lists it; unless `dry_run` the file is written, and only when it does not exist. Returns its
/// path. The vault must be new.
pub fn write_welcome(
    app_data: Option<&Path>,
    ids: &[String],
    reports: &mut [Report],
    note: SkillsNote,
    root: &Path,
    dry_run: bool,
) -> Result<Option<String>, String> {
    let Some(first) = reports.iter_mut().find(|r| r.welcome.is_some()) else {
        return Ok(None);
    };
    let path = first.welcome.clone().unwrap_or_default();
    first.paths.push(Change {
        path: path.clone(),
        status: Status::Created,
    });
    if dry_run {
        return Ok(Some(path));
    }
    let reports: &[Report] = reports;
    let language = reports.first().map(|r| r.language.as_str()).unwrap_or("en");
    let profiles = ids
        .iter()
        .map(|id| find(app_data, id))
        .collect::<Result<Vec<_>, _>>()?;
    let mut notes = Vec::new();
    for profile in profiles {
        if let Some(welcome) = &profile.welcome {
            let lang = profile.language(language).unwrap_or("en");
            let name = text_in(&profile.name, lang).to_string();
            notes.push((
                name,
                profile.asset(lang, &welcome.asset)?.trim().to_string(),
            ));
        }
    }
    let mut text = if let [(_, only)] = notes.as_slice() {
        only.clone()
    } else {
        let title = if language.eq_ignore_ascii_case("de") {
            "# Willkommen"
        } else {
            "# Welcome"
        };
        let mut text = title.to_string();
        for (name, body) in &notes {
            text.push_str(&format!("\n\n## {name}\n\n{}", demoted(body)));
        }
        text
    };
    text.push('\n');
    if let Some(section) = skills_section(language, note, &skills_of(app_data, ids)?) {
        text.push('\n');
        text.push_str(&section);
    }
    create_file(root, &path, &text)?;
    Ok(Some(path))
}

/// Creates `path` with `text` unless it exists; an existing file is never touched.
fn create_file(root: &Path, path: &str, text: &str) -> Result<Status, String> {
    let full = root.join(path);
    if full.exists() {
        return Ok(Status::Kept);
    }
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{path}: {e}"))?;
    }
    let mut file = match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&full)
    {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Ok(Status::Kept),
        Err(e) => return Err(format!("{path}: {e}")),
    };
    file.write_all(text.as_bytes())
        .map_err(|e| format!("{path}: {e}"))?;
    Ok(Status::Created)
}

/// The core block with its markers.
fn core_block() -> String {
    let core = embedded("_core/AGENTS-core.md").unwrap_or_default().trim();
    format!("{CORE_START}\n{core}\n{CORE_END}")
}

/// Whether `text` has a line that is `heading` (trailing spaces allowed).
fn has_line(text: &str, line: &str) -> bool {
    text.lines().any(|l| l.trim_end() == line)
}

/// The rules file (ADR 0019): `AGENTS.md`, or `CLAUDE.md` in a vault that has only that one. A new
/// vault also gets `CLAUDE.md` with the import `@AGENTS.md`. The core block is added when its
/// markers are missing (an existing block is left; `/vault-setup update` renews it), the profile
/// section when none of its headings is there.
fn rules_file(
    profile: &Profile,
    lang: &str,
    root: &Path,
    notices: &mut Vec<String>,
) -> Result<Rules, String> {
    let agents = root.join(AGENTS_FILE);
    let claude = root.join(CLAUDE_FILE);
    let (file, import) = match (agents.exists(), claude.exists()) {
        (false, false) => (AGENTS_FILE, Some(Status::Created)),
        (true, false) => (AGENTS_FILE, None),
        (true, true) => {
            let text = fs::read_to_string(&claude).map_err(|e| format!("{CLAUDE_FILE}: {e}"))?;
            if !has_line(text.trim_start_matches('\u{feff}'), IMPORT) {
                notices.push(format!(
                    "{CLAUDE_FILE} does not import {AGENTS_FILE} (a line {IMPORT}): Claude Code does not read the rules; {CLAUDE_FILE} was left as it is"
                ));
            }
            (AGENTS_FILE, Some(Status::Kept))
        }
        (false, true) => {
            notices.push(format!(
                "The rules are written to {CLAUDE_FILE}, which this vault has instead of {AGENTS_FILE}; nothing was moved"
            ));
            (CLAUDE_FILE, None)
        }
    };
    let original = match fs::read_to_string(root.join(file)) {
        Ok(text) => Some(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("{file}: {e}")),
    };
    let crlf = original.as_deref().is_some_and(|t| t.contains("\r\n"));
    let mut text = match &original {
        None => format!("# Vault\n\n{}\n\n{OWN_HEADING}\n", core_block()),
        Some(t) => t.replace("\r\n", "\n"),
    };
    if !(text.contains(CORE_START) && text.contains(CORE_END)) {
        // After the first heading line, else at the top.
        let mut lines: Vec<String> = text.split('\n').map(str::to_string).collect();
        let at = usize::from(lines.first().is_some_and(|l| l.starts_with("# ")));
        lines.insert(at, format!("\n{}\n", core_block()));
        text = format!("{}\n", lines.join("\n").trim_end());
    }
    if let Some(agents) = &profile.agents {
        if !agents.headings.iter().any(|h| has_line(&text, h)) {
            if !text.contains(OWN_HEADING) {
                text = format!("{}\n\n{OWN_HEADING}\n", text.trim_end());
            }
            let section = profile.asset(lang, &agents.asset)?.replace("\r\n", "\n");
            text = format!("{}\n\n{}\n", text.trim_end(), section.trim());
        }
    }
    if crlf {
        text = text.replace('\n', "\r\n");
    }
    let (text, status) = match &original {
        None => (Some(text), Status::Created),
        Some(o) if *o == text => (None, Status::Kept),
        Some(_) => (Some(text), Status::Updated),
    };
    Ok(Rules {
        file,
        text,
        status,
        import,
    })
}

#[cfg(test)]
mod tests;
