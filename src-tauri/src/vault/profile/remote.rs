//! Profiles from a Git repository (#1246) under the rules of ADR 0020: a bare clone below
//! `<app data>/profile-repos/`, pinned to the commit the user confirmed. Only the manifest and the
//! Markdown assets it names are read, from the Git objects of that commit; nothing is checked out
//! and nothing of the repository is run. The network is reached by [`add`] and [`update`] only.

use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use git2::{
    DiffOptions, ErrorClass, FetchOptions, ObjectType, Oid, Patch, RemoteRedirect, Repository,
    RepositoryInitOptions, Tree,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{core_block, parse, validator, Fault, Fetched, Profile, Texts, OWN_HEADING, SKILLS};
use crate::credentials::{host_of, TokenStore};
use crate::gitproxy;
use crate::gitsync::{callbacks, is_github_https, with_auth};

/// The folder of the clones below the app data folder, and the file there that lists them.
const FOLDER: &str = "profile-repos";
const INDEX: &str = "repositories.json";
/// The ref of a clone that holds the fetched commit; what is in use is the commit of the index.
const CANDIDATE: &str = "refs/nixe/candidate";

/// The refusal of a URL where the server shows no repository (`repository-missing` in the app).
pub const REPOSITORY_MISSING: &str = "the repository was not found or cannot be accessed";

const REPOSITORY_LIMIT: usize = 10;
const DOWNLOAD_LIMIT: usize = 20 * 1024 * 1024;
const PROFILE_LIMIT: usize = 20;
const FILE_COUNT_LIMIT: usize = 100;
const FILE_LIMIT: usize = 1024 * 1024;
const RULES_LIMIT: usize = 32 * 1024;

/// The manifest format a fetched profile may have.
const SCHEMA_VERSION: u64 = 1;
/// The files agents load as instructions, in lower case.
const AGENT_FILES: [&str; 6] = [
    "agents.md",
    "claude.md",
    "claude.local.md",
    "gemini.md",
    "skill.md",
    "copilot-instructions.md",
];

/// A repository in [`INDEX`]. Without a commit it was fetched but not confirmed: nothing of it is
/// offered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    /// `<host>/<owner>/<repository>` in lower case.
    id: String,
    url: String,
    commit: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Index {
    repositories: Vec<Entry>,
}

/// A confirmed repository, for the list of the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RepositoryInfo {
    pub id: String,
    pub url: String,
    pub commit: String,
    pub faults: Vec<FolderFault>,
}

/// A profile of a repository that is refused; `folder` is empty when it is the repository itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FolderFault {
    pub folder: String,
    pub reason: String,
}

/// What a commit does to a profile or a text of it, against the confirmed commit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Difference {
    Added,
    Changed,
    Removed,
    Unchanged,
}

/// A text of a profile as the user confirms it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReviewedText {
    /// The path in the folder of the profile.
    pub path: String,
    /// Whether it is the rules text for agents.
    pub rules: bool,
    pub change: Difference,
    /// The whole text; for a changed one every line after `+`, `-` or a space.
    pub source: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewedProfile {
    pub id: String,
    pub name: Texts,
    pub change: Difference,
    /// What it newly writes to a vault, in every language.
    pub new_paths: Vec<String>,
    pub new_skills: Vec<String>,
    /// Skills it names that are not of GravionLabs/nixe; never offered.
    pub dropped_skills: Vec<String>,
    /// The texts that differ from the confirmed commit; the rules text first.
    pub texts: Vec<ReviewedText>,
}

/// What the user confirms: a fetched commit against the one in use.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Review {
    pub id: String,
    pub commit: String,
    /// The confirmed commit; `None` for a repository that is being added.
    pub confirmed: Option<String>,
    pub profiles: Vec<ReviewedProfile>,
    pub faults: Vec<FolderFault>,
}

/// A profile of a commit with its manifest as it was understood (formatted, without escapes).
struct Loaded {
    folder: String,
    profile: Profile,
    manifest: String,
}

#[derive(Default)]
struct Contents {
    profiles: Vec<Loaded>,
    faults: Vec<FolderFault>,
}

/// Serializes the changes of [`INDEX`].
static INDEX_LOCK: Mutex<()> = Mutex::new(());

fn git(e: git2::Error) -> String {
    e.message().to_owned()
}

/// The id of the repository at `url`, which must be a plain https URL of an allowed host. This is
/// the only gate before the network.
fn repository_of(url: &str) -> Result<String, String> {
    if is_github_https(url) {
        if let Some(id) = id_of(url) {
            return Ok(id);
        }
    }
    Err(
        "only https urls of a repository of github.com or a configured host, without credentials, are supported"
            .into(),
    )
}

/// `<host>/<owner>/<repository>` of an https URL that is exactly that, in lower case without `.git`.
fn id_of(url: &str) -> Option<String> {
    let id = url.strip_prefix("https://")?.to_ascii_lowercase();
    let id = id.strip_suffix('/').unwrap_or(&id);
    let id = id.strip_suffix(".git").unwrap_or(id);
    let parts: Vec<&str> = id.split('/').collect();
    let plain = |part: &&str| {
        !part.is_empty()
            && !part.starts_with('.')
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    };
    (parts.len() == 3 && parts[1..].iter().all(plain)).then(|| id.to_owned())
}

fn base_of(app_data: Option<&Path>) -> Result<PathBuf, String> {
    app_data
        .map(|d| d.join(FOLDER))
        .ok_or_else(|| "there is no app data folder".to_string())
}

/// The bare clone of the repository `id`.
fn clone_of(base: &Path, id: &str) -> Result<PathBuf, String> {
    let url = format!("https://{id}");
    let hash = Oid::hash_object(ObjectType::Blob, url.as_bytes()).map_err(git)?;
    Ok(base.join(hash.to_string()))
}

fn read_index(base: &Path) -> Result<Index, String> {
    match fs::read_to_string(base.join(INDEX)) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("{INDEX}: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Index::default()),
        Err(e) => Err(format!("{INDEX}: {e}")),
    }
}

fn change_index<T>(
    base: &Path,
    change: impl FnOnce(&mut Index) -> Result<T, String>,
) -> Result<T, String> {
    let _lock = INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut index = read_index(base)?;
    let result = change(&mut index)?;
    let text = serde_json::to_string_pretty(&index).map_err(|e| e.to_string())?;
    crate::write::write_text_file(base, &base.join(INDEX), &format!("{text}\n"))?;
    Ok(result)
}

fn remove_clone(folder: &Path) -> Result<(), String> {
    match fs::remove_dir_all(folder) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("{}: {e}", folder.display()))
        }
        _ => Ok(()),
    }
}

// ---- Reading a commit -------------------------------------------------------------------------

/// A character that is not shown as what an agent reads: a control character (tab and line breaks
/// aside), a bidirectional control, a zero-width or a Unicode tag character.
fn is_hidden(c: char) -> bool {
    (c.is_control() && !matches!(c, '\t' | '\n' | '\r'))
        || matches!(c,
            '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{206f}'
            | '\u{ad}' | '\u{34f}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}'
            | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200d}' | '\u{2060}'..='\u{2065}'
            | '\u{3164}' | '\u{fe00}'..='\u{fe0d}' | '\u{feff}' | '\u{ffa0}'
            | '\u{fff0}'..='\u{fffb}' | '\u{1bca0}'..='\u{1bca3}' | '\u{1d173}'..='\u{1d17a}'
            | '\u{e0000}'..='\u{e0fff}')
}

/// The first hidden character of `text`. The two selectors that pick the look of an emoji are
/// allowed, but not in a row, where they could carry a message.
fn hidden_in(text: &str) -> Option<char> {
    let selector = |c: char| matches!(c, '\u{fe0e}' | '\u{fe0f}');
    let mut before = '\u{fe0f}';
    for c in text.chars() {
        if is_hidden(c) || (selector(c) && selector(before)) {
            return Some(c);
        }
        before = c;
    }
    None
}

fn readable(file: &str, text: &str) -> Result<(), String> {
    match hidden_in(text) {
        Some(c) => Err(format!(
            "{file}: the character U+{:04X} is not allowed",
            u32::from(c)
        )),
        None => Ok(()),
    }
}

/// Checks every key and text of a manifest, also one written with JSON escapes.
fn readable_json(value: &Value) -> Result<(), String> {
    match value {
        Value::String(s) => readable("profile.json", s),
        Value::Array(list) => list.iter().try_for_each(readable_json),
        Value::Object(map) => map.iter().try_for_each(|(k, v)| {
            readable("profile.json", k)?;
            readable_json(v)
        }),
        _ => Ok(()),
    }
}

/// The text of a refusal, which can quote the repository: one line that is safe to print.
fn shown(text: &str) -> String {
    let text: String = text
        .chars()
        .take(400)
        .map(|c| {
            if is_hidden(c) || c.is_whitespace() {
                ' '
            } else {
                c
            }
        })
        .collect();
    text.trim().to_owned()
}

/// The text of the regular file `path` of `tree`; a symlink or a submodule on the way is refused.
fn file_of(repo: &Repository, tree: &Tree<'_>, path: &str) -> Result<String, String> {
    let odb = repo.odb().map_err(git)?;
    let mut folder = tree.clone();
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        let (id, mode) = match folder.get_name(part) {
            Some(entry) => (entry.id(), entry.filemode_raw()),
            None => return Err(format!("{path} is missing")),
        };
        if parts.peek().is_some() {
            if mode != 0o040000 {
                return Err(format!("{path}: {part} is not a folder"));
            }
            folder = repo.find_tree(id).map_err(git)?;
            continue;
        }
        if !matches!(mode, 0o100644 | 0o100755 | 0o100664) {
            return Err(format!("{path} is not a regular file"));
        }
        let (size, _) = odb.read_header(id).map_err(git)?;
        if size > FILE_LIMIT {
            return Err(format!("{path} is larger than 1 MiB"));
        }
        let blob = repo.find_blob(id).map_err(git)?;
        let text = std::str::from_utf8(blob.content())
            .map_err(|_| format!("{path} is not UTF-8"))?
            .to_owned();
        readable(path, &text)?;
        return Ok(text);
    }
    Err(format!("{path} is missing"))
}

/// The manifest has only the fields ADR 0020 lists, whatever a later schema allows.
fn only_known_fields(json: &Value) -> Result<(), String> {
    fn only(at: &str, value: &Value, known: &[&str]) -> Result<(), String> {
        let unknown = value
            .as_object()
            .and_then(|map| map.keys().find(|k| !known.contains(&k.as_str())));
        match unknown {
            Some(key) => Err(format!("profile.json: {at}{key} is not allowed")),
            None => Ok(()),
        }
    }
    const FILE: &[&str] = &["asset", "name"];
    let values = |key: &str| {
        json[key]
            .as_object()
            .into_iter()
            .flat_map(|map| map.values())
    };
    only(
        "",
        json,
        &[
            "schemaVersion",
            "id",
            "version",
            "name",
            "description",
            "languages",
            "roles",
            "files",
            "templates",
            "agents",
            "welcome",
            "skills",
        ],
    )?;
    for role in values("roles") {
        only(
            "roles.*.",
            role,
            &["path", "description", "below", "belowIfPresent"],
        )?;
        only(
            "roles.*.belowIfPresent.",
            &role["belowIfPresent"],
            &["role", "path"],
        )?;
    }
    for file in values("files") {
        only("files.*.", file, FILE)?;
    }
    for template in json["templates"].as_array().into_iter().flatten() {
        only("templates.", template, FILE)?;
    }
    only("welcome.", &json["welcome"], FILE)?;
    only("agents.", &json["agents"], &["asset", "headings"])
}

/// Why `path` is not a safe target of ADR 0020; `.` alone is the vault root.
fn unsafe_target(path: &str) -> Option<&'static str> {
    if path == "." {
        return None;
    }
    for part in path.split('/') {
        if part.is_empty() || part.contains(['\\', ':']) || part.chars().any(char::is_control) {
            return Some("is not a relative path");
        }
        if part.starts_with('.') {
            return Some("has a part that starts with a dot");
        }
        if part.ends_with(['.', ' ']) {
            return Some("has a part that ends with a dot or a space");
        }
        // The short name Windows gives a folder such as `.claude`: `CLAUDE~1`.
        let mut after = part.split('~').skip(1);
        if after.any(|rest| rest.starts_with(|c: char| c.is_ascii_digit())) {
            return Some("has a part that looks like a short name of Windows");
        }
        // Upper case first: a case-insensitive file system folds `ſ` to `s`.
        let folded = part.to_uppercase().to_lowercase();
        if AGENT_FILES.contains(&folded.as_str()) {
            return Some("is a file that agents load as instructions");
        }
    }
    None
}

/// Every target of a profile in every language: its place in the manifest, the path, and whether it
/// is a file.
fn targets(profile: &Profile) -> Vec<(String, &str, bool)> {
    let mut places: Vec<(String, &Texts, bool)> = Vec::new();
    for (key, role) in &profile.roles {
        places.push((format!("roles.{key}.path"), &role.path, false));
        if let Some(below) = &role.below_if_present {
            places.push((
                format!("roles.{key}.belowIfPresent.path"),
                &below.path,
                false,
            ));
        }
    }
    for (key, file) in &profile.files {
        places.push((format!("files.{key}.name"), &file.name, true));
    }
    for (i, template) in profile.templates.iter().enumerate() {
        places.push((format!("templates.{i}.name"), &template.name, true));
    }
    if let Some(welcome) = &profile.welcome {
        places.push(("welcome.name".into(), &welcome.name, true));
    }
    places
        .into_iter()
        .flat_map(|(at, texts, file)| {
            texts
                .iter()
                .map(move |(language, path)| (format!("{at}.{language}"), path.as_str(), file))
        })
        .collect()
}

fn is_markdown(path: &str) -> bool {
    path.to_lowercase().ends_with(".md")
}

/// The rules of ADR 0020 for the manifest alone; the texts are checked when they are read.
fn check_manifest(profile: &Profile) -> Result<(), String> {
    for (at, path, file) in targets(profile) {
        let reason =
            unsafe_target(path).or((file && !is_markdown(path)).then_some("does not end in .md"));
        if let Some(reason) = reason {
            return Err(format!("profile.json: {at}: {path} {reason}"));
        }
    }
    for (at, asset) in profile.asset_uses() {
        let plain = asset.split('/').all(|p| !matches!(p, "" | "." | ".."));
        if !plain || !is_markdown(asset) {
            return Err(format!("profile.json: {at}: {asset} is not a .md file"));
        }
    }
    let count = profile.asset_names().len() * profile.languages.len();
    if count > FILE_COUNT_LIMIT {
        return Err(format!(
            "profile.json: it names {count} files, at most {FILE_COUNT_LIMIT} are allowed"
        ));
    }
    if let Some(agents) = &profile.agents {
        let core = core_block();
        for heading in &agents.headings {
            let taken = heading.trim_end() == OWN_HEADING
                || core.lines().any(|l| l.trim_end() == heading.trim_end());
            if !heading.starts_with("## ") || heading.chars().any(char::is_control) || taken {
                return Err(format!(
                    "profile.json: agents.headings: {heading} is not allowed"
                ));
            }
        }
    }
    Ok(())
}

/// The rules of ADR 0020 for the text that goes to the rules file.
fn check_rules(file: &str, text: &str, headings: &[String]) -> Result<(), String> {
    if text.len() > RULES_LIMIT {
        return Err(format!("{file}: the rules text is larger than 32 KiB"));
    }
    let first = text.trim_start_matches(['\r', '\n']).lines().next();
    let first = first.unwrap_or_default().trim_end();
    if !headings.iter().any(|h| h.trim_end() == first) {
        return Err(format!(
            "{file}: the rules text does not start with one of its headings"
        ));
    }
    if text.contains("<!--") {
        return Err(format!("{file}: the rules text has an HTML comment"));
    }
    let mut before = ' ';
    for c in text.chars() {
        if c == '@' && !(before.is_alphanumeric() || before == '_') {
            return Err(format!(
                "{file}: the rules text has an @ at the start of a word"
            ));
        }
        before = c;
    }
    Ok(())
}

/// Reads the profile in the top-level folder `folder`, or why it is refused as a whole.
fn load(
    repo: &Repository,
    repository: &str,
    folder: &str,
    tree: &Tree<'_>,
    validator: &jsonschema::Validator,
) -> Result<Loaded, String> {
    let text = file_of(repo, tree, "profile.json")?;
    let json: Value = serde_json::from_str(&text).map_err(|e| format!("profile.json: {e}"))?;
    readable_json(&json)?;
    only_known_fields(&json)?;
    let mut profile = parse(folder, &text, validator, &[])
        .map_err(|f| format!("profile.json: {}: {}", f[0].path, f[0].message))?;
    if json["schemaVersion"].as_u64() != Some(SCHEMA_VERSION) {
        return Err(format!(
            "profile.json: schemaVersion {} is not known",
            json["schemaVersion"]
        ));
    }
    check_manifest(&profile)?;
    let mut assets = BTreeMap::new();
    for language in &profile.languages {
        for asset in profile.asset_names() {
            let path = format!("assets/{language}/{asset}");
            let text = file_of(repo, tree, &path)?;
            if let Some(agents) = profile.agents.as_ref().filter(|a| a.asset == asset) {
                check_rules(&path, &text, &agents.headings)?;
            }
            assets.insert(format!("{language}/{asset}"), text);
        }
    }
    // A name is one line wherever it is listed.
    for name in profile.name.values_mut() {
        *name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    }
    let (skills, dropped) = std::mem::take(&mut profile.skills)
        .into_iter()
        .partition(|s| SKILLS.contains(&s.as_str()));
    profile.skills = skills;
    profile.id = format!("{repository}/{folder}");
    profile.own = Some(assets);
    profile.fetched = Some(Fetched {
        repository: repository.to_owned(),
        dropped_skills: dropped,
    });
    Ok(Loaded {
        folder: folder.to_owned(),
        profile,
        manifest: serde_json::to_string_pretty(&json).map_err(|e| e.to_string())? + "\n",
    })
}

/// The profiles of the commit `commit`: each top-level folder with a `profile.json`.
fn read_commit(repo: &Repository, repository: &str, commit: &str) -> Result<Contents, String> {
    let oid = Oid::from_str(commit).map_err(git)?;
    let root = repo.find_commit(oid).and_then(|c| c.tree()).map_err(git)?;
    let mut folders = Vec::new();
    for entry in root.iter().filter(|e| e.filemode_raw() == 0o040000) {
        let tree = repo.find_tree(entry.id()).map_err(git)?;
        if tree.get_name("profile.json").is_some() {
            let name = String::from_utf8_lossy(entry.name_bytes()).into_owned();
            folders.push((name, tree));
        }
    }
    if folders.len() > PROFILE_LIMIT {
        return Err(format!(
            "the repository has {} profiles, at most {PROFILE_LIMIT} are allowed",
            folders.len()
        ));
    }
    let validator = validator()?;
    let mut contents = Contents::default();
    for (folder, tree) in folders {
        match load(repo, repository, &folder, &tree, &validator) {
            Ok(loaded) => contents.profiles.push(loaded),
            Err(reason) => contents.faults.push(FolderFault {
                folder: shown(&folder),
                reason: shown(&reason),
            }),
        }
    }
    Ok(contents)
}

/// The contents of the confirmed commit of `entry`.
fn read_confirmed(base: &Path, entry: &Entry, commit: &str) -> Result<Contents, String> {
    let repo = Repository::open_bare(clone_of(base, &entry.id)?).map_err(git)?;
    read_commit(&repo, &entry.id, commit)
}

fn confirmed_entries(base: &Path) -> Result<Vec<(Entry, String)>, String> {
    Ok(read_index(base)?
        .repositories
        .into_iter()
        .filter_map(|e| e.commit.clone().map(|commit| (e, commit)))
        .collect())
}

/// The profiles of the confirmed repositories and the faults; never reaches the network.
pub(super) fn profiles(app_data: Option<&Path>) -> (Vec<Profile>, Vec<Fault>) {
    let (mut profiles, mut faults) = (Vec::new(), Vec::new());
    let Some(base) = app_data.map(|d| d.join(FOLDER)) else {
        return (profiles, faults);
    };
    let entries = confirmed_entries(&base).unwrap_or_else(|reason| {
        faults.push(Fault {
            folder: base.clone(),
            reason,
        });
        Vec::new()
    });
    for (entry, commit) in entries {
        match read_confirmed(&base, &entry, &commit) {
            Ok(contents) => {
                profiles.extend(contents.profiles.into_iter().map(|l| l.profile));
                faults.extend(contents.faults.into_iter().map(|f| Fault {
                    folder: PathBuf::from(format!("{}/{}", entry.id, f.folder)),
                    reason: f.reason,
                }));
            }
            Err(reason) => faults.push(Fault {
                folder: PathBuf::from(&entry.id),
                reason,
            }),
        }
    }
    (profiles, faults)
}

/// The profile with the qualified id `id` of a confirmed repository.
pub(super) fn find(app_data: Option<&Path>, id: &str) -> Result<Profile, String> {
    let unknown = || format!("unknown profile: {id}");
    let (repository, folder) = id.rsplit_once('/').ok_or_else(unknown)?;
    let base = base_of(app_data)?;
    let (entry, commit) = confirmed_entries(&base)?
        .into_iter()
        .find(|(e, _)| e.id == repository)
        .ok_or_else(unknown)?;
    let contents = read_confirmed(&base, &entry, &commit)?;
    if let Some(fault) = contents.faults.iter().find(|f| f.folder == folder) {
        return Err(format!("unknown profile: {id}; {}", fault.reason));
    }
    contents
        .profiles
        .into_iter()
        .find(|l| l.folder == folder)
        .map(|l| l.profile)
        .ok_or_else(unknown)
}

/// The confirmed repositories with the faults of their profiles.
pub fn repositories(app_data: Option<&Path>) -> Result<Vec<RepositoryInfo>, String> {
    let Some(base) = app_data.map(|d| d.join(FOLDER)) else {
        return Ok(Vec::new());
    };
    let entries = confirmed_entries(&base)?;
    Ok(entries
        .into_iter()
        .map(|(entry, commit)| RepositoryInfo {
            faults: match read_confirmed(&base, &entry, &commit) {
                Ok(contents) => contents.faults,
                Err(reason) => vec![FolderFault {
                    folder: String::new(),
                    reason,
                }],
            },
            id: entry.id,
            url: entry.url,
            commit,
        })
        .collect())
}

// ---- Fetching ---------------------------------------------------------------------------------

fn open_or_init(folder: &Path) -> Result<Repository, String> {
    if let Ok(repo) = Repository::open_bare(folder) {
        return Ok(repo);
    }
    remove_clone(folder)?;
    let mut options = RepositoryInitOptions::new();
    options.bare(true).mkpath(true).external_template(false);
    Repository::init_opts(folder, &options).map_err(git)
}

/// Refuses a URL whose server answers with a redirect or shows no repository. libgit2 follows a
/// redirect on the same host whatever it is told, for example to the new owner of a renamed
/// repository. The token goes to the host of `url` only, as for the fetch.
fn refuse_redirect(url: &str, store: &dyn TokenStore, proxy: Option<&str>) -> Result<(), String> {
    if !url.starts_with("http") {
        return Ok(());
    }
    let mut config = ureq::Agent::config_builder()
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)));
    // Else `ureq` keeps the one it reads from the environment itself.
    let named = proxy.and_then(|p| ureq::Proxy::new(p).ok());
    if named.is_some() {
        config = config.proxy(named);
    }
    let agent: ureq::Agent = config.build().into();
    let mut request = agent.get(format!(
        "{}/info/refs?service=git-upload-pack",
        url.trim_end_matches('/')
    ));
    if let Some(host) = host_of(url).filter(|_| is_github_https(url)) {
        if let Some(token) = store.get(&host)? {
            let basic = STANDARD.encode(format!("x-access-token:{token}"));
            request = request.header("Authorization", format!("Basic {basic}"));
        }
    }
    let answer = request.call().map_err(|e| match proxy {
        Some(proxy) if is_proxy_failure(&e) => gitproxy::failed(proxy, &e.to_string()),
        _ => format!("network: {e}"),
    })?;
    let status = answer.status();
    if status.is_redirection() {
        return Err(
            "the server answers with a redirect, which is not followed; the repository was moved or renamed"
                .into(),
        );
    }
    match status.as_u16() {
        // 401: the fetch says whether it is the token.
        200..=299 | 401 => Ok(()),
        403 | 404 | 410 | 451 => Err(REPOSITORY_MISSING.into()),
        code => Err(format!("network: the server answered with status {code}")),
    }
}

/// Whether a request through a proxy ended at the proxy: every connection goes to it.
fn is_proxy_failure(error: &ureq::Error) -> bool {
    use ureq::Error;
    match error {
        Error::ConnectProxyFailed(_) | Error::ConnectionFailed | Error::HostNotFound => true,
        Error::Io(e) => e.kind() == std::io::ErrorKind::ConnectionRefused,
        _ => false,
    }
}

/// An error of a transfer in words the app has a message for.
fn worded(e: git2::Error) -> git2::Error {
    match e.class() {
        ErrorClass::Net | ErrorClass::Http | ErrorClass::Ssl => {
            git2::Error::from_str(&format!("network: {}", e.message()))
        }
        _ => e,
    }
}

/// Fetches the default branch of `url` into [`CANDIDATE`] and returns its commit. Redirects are not
/// followed, and the transfer stops at `limit` bytes.
fn fetch(
    repo: &Repository,
    url: &str,
    store: &dyn TokenStore,
    limit: usize,
) -> Result<String, String> {
    if let Ok(mut old) = repo.find_reference(CANDIDATE) {
        old.delete().map_err(git)?;
    }
    let too_large = Cell::new(false);
    let fetched = with_auth(url, store, |auth| {
        let proxy = gitproxy::detect(Some(repo), None, url);
        refuse_redirect(url, store, proxy.as_deref()).map_err(|e| git2::Error::from_str(&e))?;
        // Not a named one: nothing about it is written to the configuration of the clone.
        let mut remote = repo.remote_anonymous(url)?;
        if remote.url().unwrap_or_default() != url {
            return Err(git2::Error::from_str(
                "the Git configuration of this computer replaces the URL (insteadOf)",
            ));
        }
        let mut cb = callbacks(auth);
        cb.transfer_progress(|p| {
            let over = p.received_bytes() > limit;
            too_large.set(too_large.get() || over);
            !over
        });
        let mut options = FetchOptions::new();
        options
            .remote_callbacks(cb)
            .follow_redirects(RemoteRedirect::None)
            .download_tags(git2::AutotagOption::None)
            .update_fetchhead(false)
            .proxy_options(gitproxy::options());
        let spec = format!("+HEAD:{CANDIDATE}");
        remote
            .fetch(&[spec], Some(&mut options), None)
            .map_err(|e| worded(gitproxy::explain(e, Some(repo), None, url)))
    });
    if too_large.get() {
        return Err(format!(
            "the download is larger than {} MiB",
            DOWNLOAD_LIMIT / 1024 / 1024
        ));
    }
    fetched?;
    candidate(repo).ok_or_else(|| "the repository has no commit".to_string())
}

fn candidate(repo: &Repository) -> Option<String> {
    let commit = repo.find_reference(CANDIDATE).ok()?.peel_to_commit().ok()?;
    Some(commit.id().to_string())
}

/// Fetches the repository at `url`, to be confirmed. Nothing of it is offered yet.
pub fn add(app_data: Option<&Path>, url: &str, store: &dyn TokenStore) -> Result<Review, String> {
    let url = url.trim();
    let id = repository_of(url)?;
    add_from(&base_of(app_data)?, &id, url, store)
}

/// [`add`] below the check of the URL.
fn add_from(base: &Path, id: &str, url: &str, store: &dyn TokenStore) -> Result<Review, String> {
    check_room(&read_index(base)?, id)?;
    fs::create_dir_all(base).map_err(|e| format!("{}: {e}", base.display()))?;
    let folder = clone_of(base, id)?;
    remove_clone(&folder)?;
    let review = (|| {
        let repo = open_or_init(&folder)?;
        let commit = fetch(&repo, url, store, DOWNLOAD_LIMIT)?;
        let contents = read_commit(&repo, id, &commit)?;
        if contents.profiles.is_empty() && contents.faults.is_empty() {
            return Err("the repository has no profile".to_string());
        }
        // What was fetched before and never confirmed is dropped.
        let stale = change_index(base, |index| {
            let (stale, mut kept): (Vec<_>, Vec<_>) = index
                .repositories
                .drain(..)
                .partition(|e| e.commit.is_none());
            kept.push(Entry {
                id: id.to_owned(),
                url: url.to_owned(),
                commit: None,
            });
            index.repositories = kept;
            Ok(stale)
        })?;
        for entry in stale.iter().filter(|e| e.id != id) {
            let _ = remove_clone(&clone_of(base, &entry.id)?);
        }
        review(id, commit, None, &Contents::default(), contents)
    })();
    if review.is_err() {
        let _ = remove_clone(&folder);
    }
    review
}

/// Refuses a repository that is there already or one too many.
fn check_room(index: &Index, id: &str) -> Result<(), String> {
    let confirmed = || index.repositories.iter().filter(|e| e.commit.is_some());
    if confirmed().any(|e| e.id == id) {
        return Err(format!("already exists: {id}"));
    }
    if confirmed().count() >= REPOSITORY_LIMIT {
        return Err(format!(
            "at most {REPOSITORY_LIMIT} repositories can be added"
        ));
    }
    Ok(())
}

fn entry_of(index: &Index, id: &str) -> Result<Entry, String> {
    index
        .repositories
        .iter()
        .find(|e| e.id == id)
        .cloned()
        .ok_or_else(|| format!("unknown repository: {id}"))
}

/// Fetches the repository `id` again and returns what its newest commit changes. The confirmed
/// commit stays in use.
pub fn update(app_data: Option<&Path>, id: &str, store: &dyn TokenStore) -> Result<Review, String> {
    let base = base_of(app_data)?;
    repository_of(&entry_of(&read_index(&base)?, id)?.url)?;
    update_from(&base, id, store)
}

/// [`update`] below the check of the URL.
fn update_from(base: &Path, id: &str, store: &dyn TokenStore) -> Result<Review, String> {
    let entry = entry_of(&read_index(base)?, id)?;
    let confirmed = entry
        .commit
        .ok_or_else(|| format!("unknown repository: {id}"))?;
    let repo = open_or_init(&clone_of(base, id)?)?;
    let commit = fetch(&repo, &entry.url, store, DOWNLOAD_LIMIT)?;
    let new = read_commit(&repo, id, &commit)?;
    // A clone that was lost has no old side: everything is shown as new.
    let old = read_commit(&repo, id, &confirmed).unwrap_or_default();
    review(id, commit, Some(confirmed), &old, new)
}

/// Puts the commit the user was shown into use; refused when it is not the one fetched last.
pub fn confirm(app_data: Option<&Path>, id: &str, commit: &str) -> Result<(), String> {
    let base = base_of(app_data)?;
    let repo = Repository::open_bare(clone_of(&base, id)?).map_err(git)?;
    if candidate(&repo).as_deref() != Some(commit) {
        return Err("the commit is not the one that was shown; fetch it again".into());
    }
    let contents = read_commit(&repo, id, commit)?;
    change_index(&base, |index| {
        if entry_of(index, id)?.commit.is_none() {
            check_room(index, id)?;
            if contents.profiles.is_empty() {
                return Err("the repository has no profile that can be used".into());
            }
        }
        for entry in index.repositories.iter_mut().filter(|e| e.id == id) {
            entry.commit = Some(commit.to_owned());
        }
        Ok(())
    })
}

/// Drops a repository that was fetched by [`add`] and not confirmed; a confirmed one stays.
pub fn discard(app_data: Option<&Path>, id: &str) -> Result<(), String> {
    let base = base_of(app_data)?;
    match entry_of(&read_index(&base)?, id) {
        Ok(entry) if entry.commit.is_none() => remove(app_data, id),
        _ => Ok(()),
    }
}

/// Removes the repository `id` with its clone. No vault changes.
pub fn remove(app_data: Option<&Path>, id: &str) -> Result<(), String> {
    let base = base_of(app_data)?;
    entry_of(&read_index(&base)?, id)?;
    change_index(&base, |index| {
        index.repositories.retain(|e| e.id != id);
        Ok(())
    })?;
    remove_clone(&clone_of(&base, id)?)
}

// ---- The review -------------------------------------------------------------------------------

/// Every line of both texts after `+`, `-` or a space.
fn diff(old: &str, new: &str) -> Result<String, String> {
    let mut options = DiffOptions::new();
    // More than the lines of a file of 1 MiB: the whole text is shown.
    options.force_text(true).context_lines(2_000_000);
    let patch = Patch::from_buffers(
        old.as_bytes(),
        None,
        new.as_bytes(),
        None,
        Some(&mut options),
    )
    .map_err(git)?;
    let mut out = String::new();
    for hunk in 0..patch.num_hunks() {
        for i in 0..patch.num_lines_in_hunk(hunk).map_err(git)? {
            let line = patch.line_in_hunk(hunk, i).map_err(git)?;
            if matches!(line.origin(), '+' | '-' | ' ') {
                out.push(line.origin());
                out.push_str(&String::from_utf8_lossy(line.content()));
                if !out.ends_with('\n') {
                    out.push('\n');
                }
            }
        }
    }
    Ok(out)
}

/// The texts of a profile by path, each with whether it is the rules text.
fn texts(loaded: &Loaded) -> BTreeMap<String, (bool, &str)> {
    let rules = loaded.profile.agents.as_ref().map(|a| a.asset.as_str());
    let assets = loaded.profile.own.iter().flatten().map(|(key, text)| {
        let is_rules = key.split_once('/').map(|(_, asset)| asset) == rules;
        (format!("assets/{key}"), (is_rules, text.as_str()))
    });
    assets
        .chain([(
            "profile.json".to_string(),
            (false, loaded.manifest.as_str()),
        )])
        .collect()
}

fn reviewed_texts(old: Option<&Loaded>, new: &Loaded) -> Result<Vec<ReviewedText>, String> {
    let before = old.map(texts).unwrap_or_default();
    let after = texts(new);
    let mut found = Vec::new();
    for (path, (rules, text)) in &after {
        // A known text that becomes the rules text is shown like a new one.
        let known = before.get(path).filter(|(was, _)| *was || !*rules);
        let (change, source) = match known {
            Some((_, old)) if old == text => continue,
            Some((_, old)) => (Difference::Changed, diff(old, text)?),
            None => (Difference::Added, (*text).to_owned()),
        };
        found.push(ReviewedText {
            path: path.clone(),
            rules: *rules,
            change,
            source,
        });
    }
    for (path, (rules, text)) in before.iter().filter(|(p, _)| !after.contains_key(*p)) {
        found.push(ReviewedText {
            path: path.clone(),
            rules: *rules,
            change: Difference::Removed,
            source: (*text).to_owned(),
        });
    }
    found.sort_by_key(|t| (!t.rules, t.path != "profile.json", t.path.clone()));
    Ok(found)
}

fn review(
    id: &str,
    commit: String,
    confirmed: Option<String>,
    old: &Contents,
    new: Contents,
) -> Result<Review, String> {
    let paths = |l: &Loaded| -> BTreeSet<String> {
        targets(&l.profile)
            .into_iter()
            .map(|(_, path, _)| path.to_owned())
            .collect()
    };
    let mut profiles = Vec::new();
    for loaded in &new.profiles {
        let before = old.profiles.iter().find(|l| l.folder == loaded.folder);
        let texts = reviewed_texts(before, loaded)?;
        let known_paths = before.map(paths).unwrap_or_default();
        let known_skills = before.map(|l| l.profile.skills.as_slice());
        let profile = &loaded.profile;
        profiles.push(ReviewedProfile {
            id: profile.id.clone(),
            name: profile.name.clone(),
            change: match before {
                None => Difference::Added,
                Some(_) if texts.is_empty() => Difference::Unchanged,
                Some(_) => Difference::Changed,
            },
            new_paths: paths(loaded).difference(&known_paths).cloned().collect(),
            new_skills: profile
                .skills
                .iter()
                .filter(|s| !known_skills.unwrap_or_default().contains(s))
                .cloned()
                .collect(),
            dropped_skills: profile
                .fetched
                .as_ref()
                .map(|f| f.dropped_skills.clone())
                .unwrap_or_default(),
            texts,
        });
    }
    let gone = old
        .profiles
        .iter()
        .filter(|o| !new.profiles.iter().any(|n| n.folder == o.folder));
    profiles.extend(gone.map(|loaded| ReviewedProfile {
        id: loaded.profile.id.clone(),
        name: loaded.profile.name.clone(),
        change: Difference::Removed,
        new_paths: Vec::new(),
        new_skills: Vec::new(),
        dropped_skills: Vec::new(),
        texts: Vec::new(),
    }));
    Ok(Review {
        id: id.to_owned(),
        commit,
        confirmed,
        profiles,
        faults: new.faults,
    })
}

#[cfg(test)]
mod tests;
