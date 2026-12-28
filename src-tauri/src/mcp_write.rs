//! The write tools of `nixe mcp`, offered only with `--allow-write`: `create_note` (#789),
//! `append_note` (#790) and `set_property` (#791). Every write goes through the guard of this
//! module and through `Target`:
//! vault-relative note paths only, nothing outside the vault root (symlinks resolved), no path
//! component that starts with `.` (Git internals, vault configuration, agent scripts and
//! settings), and nothing above `write::MAX_BYTES`. Creating never replaces a file; an existing
//! note is only replaced against the text that was read from it. With `--review-branch` (#795)
//! the writes go to a review branch instead of the working tree (`branch`).

mod branch;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, FixedOffset};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::{schemars, tool, tool_router};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::cli::CliError;
use crate::index::scan;
use crate::mcp::{refuse_outside, McpRoot, VaultServer};
use crate::vault::frontmatter;
use crate::{cli_write, daily, fileops, write};

pub(crate) use branch::checked_branch;
use branch::BranchTarget;

/// Where a write lands: the files of the vault, or one commit per call on a review branch
/// (`--review-branch`, #795) without a checkout.
pub(crate) enum Target {
    WorkingTree,
    Branch(BranchTarget),
}

impl Target {
    /// The review branch the writes go to; `None` for the working tree.
    fn branch(&self) -> Option<&str> {
        match self {
            Target::WorkingTree => None,
            Target::Branch(b) => Some(b.name()),
        }
    }

    /// Creates the note `rel` (vault-relative) below `root` with `content` and returns its
    /// normalised vault-relative path. Fails, writing nothing, when the guard refuses the path or
    /// the content, or when a file of that name exists.
    pub(crate) fn create(&self, root: &Path, rel: &str, content: &str) -> Result<String, String> {
        match self {
            Target::WorkingTree => create_in_tree(root, rel, content),
            Target::Branch(b) => b.create(root, rel, content),
        }
    }

    /// The text of the note `rel` (vault-relative) below `root`; `None` when there is no such
    /// file. Fails when the guard refuses the path.
    pub(crate) fn read(&self, root: &Path, rel: &str) -> Result<Option<String>, String> {
        match self {
            Target::WorkingTree => read_in_tree(root, rel),
            Target::Branch(b) => b.read(root, rel),
        }
    }

    /// Replaces the text of the existing note `rel` with `content`. Writes nothing when the guard
    /// refuses the path or the content, or when the note no longer holds `expected`.
    pub(crate) fn replace(
        &self,
        root: &Path,
        rel: &str,
        expected: &str,
        content: &str,
    ) -> Result<(), String> {
        match self {
            Target::WorkingTree => replace_in_tree(root, rel, expected, content),
            Target::Branch(b) => b.replace(root, rel, expected, content),
        }
    }
}

/// The path `rel` normalised (forward slashes, no empty or `.` parts) when the guard allows a
/// write to it: inside the vault, no component starting with `.`, a `.md` note.
pub(crate) fn checked_rel(rel: &str) -> Result<String, String> {
    refuse_outside(rel)?;
    if rel.contains(':') {
        return Err(format!("{rel}: the path is outside the vault"));
    }
    let parts: Vec<&str> = rel
        .split(['/', '\\'])
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    if let Some(hidden) = parts.iter().find(|p| p.starts_with('.')) {
        return Err(format!(
            "{rel}: {hidden} is a hidden folder or file; nothing is written there"
        ));
    }
    let joined = parts.join("/");
    if !joined.to_ascii_lowercase().ends_with(".md") || joined.len() <= ".md".len() {
        return Err(format!("{rel}: not a note file (.md)"));
    }
    Ok(joined)
}

/// Refuses content the editor would not write either.
pub(crate) fn check_size(content: &str) -> Result<(), String> {
    if content.len() > write::MAX_BYTES {
        return Err(format!(
            "the content is larger than {} bytes",
            write::MAX_BYTES
        ));
    }
    Ok(())
}

/// The absolute path of the checked `rel` below the canonical `root`, symlinks resolved; refused
/// when it leaves the vault or a resolved component starts with `.`.
fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let abs = fileops::confined(root, &root.join(rel)).map_err(|_| outside(rel))?;
    let inside = abs.strip_prefix(root).map_err(|_| outside(rel))?;
    if inside
        .components()
        .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
    {
        return Err(format!(
            "{rel}: leads into a hidden folder; nothing is written there"
        ));
    }
    Ok(abs)
}

/// `resolve` for a note that may exist: a symlink must not lead to a file that is no note.
fn resolve_note(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let abs = resolve(root, rel)?;
    if !abs
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md"))
    {
        return Err(format!("{rel}: not a note file (.md)"));
    }
    Ok(abs)
}

/// The error `e` of a file operation on `rel`, without the absolute path it starts with.
fn failed_on(rel: &str, e: &str) -> String {
    format!("{rel}: {}", e.rsplit(": ").next().unwrap_or(e))
}

fn outside(rel: &str) -> String {
    format!("{rel}: the path is outside the vault")
}

fn exists(rel: &str) -> String {
    format!("{rel}: the note exists already; nothing was written (append to it instead)")
}

fn create_in_tree(root: &Path, rel: &str, content: &str) -> Result<String, String> {
    let root = fileops::canonical_root(root)?;
    let rel = checked_rel(rel)?;
    check_size(content)?;
    let abs = resolve(&root, &rel)?;
    if fs::symlink_metadata(&abs).is_ok() {
        return Err(exists(&rel));
    }
    if let Some(dir) = abs.parent().filter(|d| *d != root) {
        fileops::create_dir(&root, dir).map_err(|_| outside(&rel))?;
    }
    // Create-new: a file that appeared in between is never replaced.
    fileops::create_file(&root, &abs).map_err(|e| {
        if fs::symlink_metadata(&abs).is_ok() {
            exists(&rel)
        } else {
            failed_on(&rel, &e.detail)
        }
    })?;
    if !content.is_empty() {
        // Against the empty text: a writer that filled the new file meanwhile is not overwritten.
        write::replace_text_file(&root, &abs, "", content).map_err(|e| failed_on(&rel, &e))?;
    }
    Ok(rel)
}

fn read_in_tree(root: &Path, rel: &str) -> Result<Option<String>, String> {
    let root = fileops::canonical_root(root)?;
    let rel = checked_rel(rel)?;
    let abs = resolve_note(&root, &rel)?;
    match fs::read_to_string(&abs) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{rel}: {e}")),
    }
}

fn replace_in_tree(root: &Path, rel: &str, expected: &str, content: &str) -> Result<(), String> {
    let root = fileops::canonical_root(root)?;
    let rel = checked_rel(rel)?;
    check_size(content)?;
    let abs = resolve_note(&root, &rel)?;
    write::replace_text_file(&root, &abs, expected, content).map_err(|e| failed_on(&rel, &e))
}

/// Appends `text` on its own line(s) to the existing note `rel`.
fn append_to(target: &Target, root: &Path, rel: &str, text: &str) -> Result<(), String> {
    let old = target
        .read(root, rel)?
        .ok_or_else(|| format!("{rel}: no such note (create it with create_note)"))?;
    let new = cli_write::appended(old.clone(), text);
    target.replace(root, rel, &old, &new)
}

/// Sets one frontmatter property of the existing note `rel`.
fn set_in(target: &Target, root: &Path, rel: &str, key: &str, value: &Value) -> Result<(), String> {
    let old = target
        .read(root, rel)?
        .ok_or_else(|| format!("{rel}: no such note (create it with create_note)"))?;
    let new = frontmatter::set_property(&old, key, value).map_err(|e| format!("{rel}: {e}"))?;
    target.replace(root, rel, &old, &new)
}

/// Appends `text` to the daily note of `now`, creating it from its template when it is missing.
fn append_daily(
    target: &Target,
    root: &Path,
    text: &str,
    now: &DateTime<FixedOffset>,
) -> Result<Written, String> {
    let config = fileops::daily_notes_config(root);
    let path = checked_rel(&daily::daily_path(root, &config, now).map_err(message)?)?;
    if target.read(root, &path)?.is_some() {
        append_to(target, root, &path, text)?;
        return Ok(Written {
            path,
            created: false,
            review: None,
        });
    }
    let start = match target {
        Target::WorkingTree => {
            if let Some(template) = &config.template {
                confined_template(root, template)?;
            }
            daily::new_text(root, &config, &path, now).map_err(message)?
        }
        Target::Branch(b) => {
            let template = match &config.template {
                Some(t) => {
                    let t = if t.to_lowercase().ends_with(".md") {
                        t.clone()
                    } else {
                        format!("{t}.md")
                    };
                    b.read_file(root, &t)?
                        .ok_or_else(|| format!("template {t}: not on {}", b.name()))?
                }
                None => String::new(),
            };
            let title = Path::new(&path)
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            daily::expand_template(&template, &title, now, daily::Locale::of_vault(root))
        }
    };
    let path = target.create(root, &path, &cli_write::appended(start, text))?;
    Ok(Written {
        path,
        created: true,
        review: None,
    })
}

/// Refuses a daily note template outside the vault: its text would reach a note the agent reads.
/// A missing template is left to the caller, which reports it.
fn confined_template(root: &Path, template: &str) -> Result<(), String> {
    refuse_outside(template)?;
    let mut file = root.join(template);
    if !template.to_lowercase().ends_with(".md") {
        file = root.join(format!("{template}.md"));
    }
    match dunce::canonicalize(file) {
        Ok(file) if !file.starts_with(fileops::canonical_root(root)?) => Err(outside(template)),
        _ => Ok(()),
    }
}

/// The vault-relative path of the new note `name`: in `folder`, else in the new-note folder of the
/// vault. A folder of the caller is checked before its outer slashes are trimmed.
fn note_rel(root: &Path, folder: Option<String>, name: &str) -> Result<String, String> {
    let folder = match folder {
        Some(f) => {
            refuse_outside(&f)?;
            f
        }
        None => cli_write::default_folder(root),
    };
    let folder = folder.trim_matches(['/', '\\']);
    Ok(if folder.is_empty() {
        name.to_string()
    } else {
        format!("{folder}/{name}")
    })
}

/// What a call of `append_note` appends to: the note it names, or `None` for today's daily note.
fn append_goal<'a>(
    text: &str,
    note: Option<&'a str>,
    daily: Option<bool>,
) -> Result<Option<&'a str>, String> {
    if text.is_empty() {
        return Err("nothing to append: `text` is empty".into());
    }
    if daily.unwrap_or(false) == note.is_some() {
        return Err("name either `note` or `daily: true`".into());
    }
    Ok(note)
}

fn message(e: CliError) -> String {
    match e {
        CliError::Usage(m) | CliError::Failed(m) => m,
    }
}

/// The text of `template` (a name or a vault-relative path of a note in the template folder); on a
/// review branch from the branch tip.
fn template_text(target: &Target, root: &Path, template: &str) -> Result<String, String> {
    let folder = fileops::template_folder(root)
        .ok_or_else(|| format!("{template}: the vault sets no template folder"))?;
    refuse_outside(template)?;
    let clean = |s: &str| {
        s.replace('\\', "/")
            .split('/')
            .filter(|p| !p.is_empty() && *p != ".")
            .collect::<Vec<_>>()
            .join("/")
    };
    let (folder, mut name) = (clean(&folder), clean(template));
    if !name.to_ascii_lowercase().ends_with(".md") {
        name.push_str(".md");
    }
    let rel = if name.starts_with(&format!("{folder}/")) {
        name
    } else if name.contains('/') {
        return Err(format!(
            "{template}: outside the template folder ({folder})"
        ));
    } else {
        format!("{folder}/{name}")
    };
    if let Target::Branch(b) = target {
        return b
            .read_file(root, &rel)?
            .ok_or_else(|| format!("{template}: no such template in {folder} on {}", b.name()));
    }
    let root = fileops::canonical_root(root)?;
    let missing = |_| format!("{template}: no such template in {folder}");
    let dir = dunce::canonicalize(root.join(&folder)).map_err(missing)?;
    let file = dunce::canonicalize(root.join(&rel)).map_err(missing)?;
    // A symlink in the template folder must not lead out of it.
    if !file.starts_with(&dir) || !dir.starts_with(&root) {
        return Err(format!(
            "{template}: outside the template folder ({folder})"
        ));
    }
    fs::read_to_string(&file).map_err(|e| format!("{template}: {e}"))
}

/// The text of a new note: the expanded template, then `content` on its own line(s).
fn note_text(template: Option<String>, content: Option<&str>) -> String {
    match (template, content.filter(|c| !c.is_empty())) {
        (Some(t), Some(c)) => cli_write::appended(t, c),
        (Some(t), None) => t,
        (None, c) => c.unwrap_or_default().to_string(),
    }
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
struct CreateArgs {
    /// Title of the note; it becomes the file name `<title>.md`.
    title: String,
    /// Vault-relative folder; default: the new-note folder of the vault, else the vault root.
    /// A missing folder is created.
    folder: Option<String>,
    /// Name or vault-relative path of a note in the template folder; `{{title}}`, `{{date}}`
    /// and `{{time}}` are expanded.
    template: Option<String>,
    /// Markdown text of the note; with a template it follows the template text.
    content: Option<String>,
    /// Name of the vault, when the server covers several.
    vault: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
struct AppendArgs {
    /// Markdown text to add at the end, on its own line(s); not empty.
    text: String,
    /// Vault-relative path (with or without `.md`) or unique name of an existing note. Give
    /// either `note` or `daily`.
    note: Option<String>,
    /// `true` appends to today's daily note, which is created when missing.
    daily: Option<bool>,
    /// Name of the vault, when the server covers several.
    vault: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
struct SetPropertyArgs {
    /// Vault-relative path (with or without `.md`) or unique name of an existing note.
    note: String,
    /// The top-level frontmatter key; no `:`, no line break, no leading space.
    key: String,
    /// The new value: a string, a number, a boolean or a list of strings.
    #[schemars(schema_with = "property_value_schema")]
    value: Value,
    /// Name of the vault, when the server covers several.
    vault: Option<String>,
}

fn property_value_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "anyOf": [
            {"type": "string"},
            {"type": "number"},
            {"type": "boolean"},
            {"type": "array", "items": {"type": "string"}}
        ]
    })
}

/// The result of `set_property`.
#[derive(Debug, Serialize)]
struct PropertySet {
    path: String,
    key: String,
    value: Value,
    #[serde(flatten)]
    review: Option<Review>,
}

/// The result of `create_note` and `append_note`: the note and whether this call created it.
#[derive(Debug, Serialize)]
struct Written {
    path: String,
    created: bool,
    #[serde(flatten)]
    review: Option<Review>,
}

/// Added to a result when the write went to a review branch.
#[derive(Debug, Serialize)]
struct Review {
    branch: String,
    message: String,
}

impl Review {
    fn of(target: &Target) -> Option<Self> {
        target.branch().map(|b| Review {
            branch: b.to_string(),
            message: format!(
                "Committed to the review branch {b}; the change waits for review in Nixe (Git view, Review). The files of the vault are unchanged."
            ),
        })
    }
}

/// The note `name` (a path or a unique name) for a write: from the index of the working tree, or
/// from the notes of the branch tip.
fn note_for(
    target: &Target,
    conn: &mut rusqlite::Connection,
    root: &McpRoot,
    canonical: &Path,
    name: &str,
) -> Result<String, String> {
    match target {
        Target::WorkingTree => {
            scan(conn, &root.path, |_| {}).map_err(|e| format!("index: {e}"))?;
            VaultServer::note(conn, name)
        }
        Target::Branch(b) => {
            refuse_outside(name)?;
            let paths = b.notes(canonical)?;
            crate::vault::resolve::resolve_link(name.trim_start_matches("./"), &paths).ok_or_else(
                || {
                    format!(
                        "{name}: no such note on {}, or the name is ambiguous",
                        b.name()
                    )
                },
            )
        }
    }
}

/// Brings the index up to date after a write to the working tree; a branch write leaves the
/// working tree, and so the index, as it was.
fn rescan(target: &Target, conn: &mut rusqlite::Connection, root: &McpRoot) -> Result<(), String> {
    if let Target::WorkingTree = target {
        scan(conn, &root.path, |_| {}).map_err(|e| format!("index: {e}"))?;
    }
    Ok(())
}

impl VaultServer {
    /// The target of one call of `tool` on `root`: the review branch for the first root when
    /// `--review-branch` is set (other roots are refused), else the working tree.
    fn target(&self, root: &Arc<McpRoot>, tool: &'static str) -> Result<Target, String> {
        let Some(name) = &self.review_branch else {
            return Ok(Target::WorkingTree);
        };
        match self.roots.first() {
            Some(first) if Arc::ptr_eq(first, root) => {
                Ok(Target::Branch(BranchTarget::new(name, tool)))
            }
            _ => Err(format!(
                "{}: writes go to the review branch {name} of the first root only; nothing was written",
                root.name
            )),
        }
    }

    /// Adds the write tools when `allow` is set (`--allow-write`); without it they do not exist.
    pub fn allow_write(mut self, allow: bool) -> Self {
        if allow {
            self.tool_router.merge(VaultServer::write_router());
        }
        self
    }
}

#[tool_router(router = write_router)]
impl VaultServer {
    #[tool(
        description = "Creates a new note and returns {path, created: true} with its vault-relative path. Goes to `folder`, else the vault's new-note folder; `template` names a note of the template folder. Never replaces a note: an existing name is an error (append to it instead). Hidden folders (starting with `.`) and paths outside the vault are refused.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false
        )
    )]
    fn create_note(&self, Parameters(a): Parameters<CreateArgs>) -> Result<String, String> {
        let root = self.pick(a.vault.as_deref())?;
        let canonical = fileops::canonical_root(&root.path)?;
        let name = cli_write::note_file_name(&a.title).map_err(message)?;
        let rel = note_rel(&canonical, a.folder, &name)?;
        let target = self.target(root, "create_note")?;
        // The guard runs before the template is read and before anything is created.
        let checked = checked_rel(&rel)?;
        if let Target::WorkingTree = target {
            resolve(&canonical, &checked)?;
        }
        let title = name.strip_suffix(".md").unwrap_or(&name);
        let (now, locale) = (chrono::Local::now(), daily::Locale::of_vault(&canonical));
        let template = (a.template.as_deref())
            .map(|t| template_text(&target, &canonical, t))
            .transpose()?
            .map(|t| daily::expand_template(&t, title, &now.fixed_offset(), locale));
        let text = note_text(template, a.content.as_deref());
        // Held to the end: two writes of this server do not run into each other.
        let mut conn = root.conn.lock().map_err(|_| "index is unavailable")?;
        let path = target.create(&canonical, &rel, &text)?;
        // The next search sees the note.
        rescan(&target, &mut conn, root)?;
        serde_json::to_string_pretty(&Written {
            path,
            created: true,
            review: Review::of(&target),
        })
        .map_err(|e| e.to_string())
    }

    #[tool(
        description = "Appends `text` on its own line(s) to the end of a note and returns {path, created}. Name either an existing `note` (a missing or ambiguous name is an error; create notes with create_note) or set `daily: true` for today's daily note, which is created from its template when missing (created: true). Nothing else in the note changes. Hidden folders (starting with `.`) and paths outside the vault are refused.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false
        )
    )]
    fn append_note(&self, Parameters(a): Parameters<AppendArgs>) -> Result<String, String> {
        let goal = append_goal(&a.text, a.note.as_deref(), a.daily)?;
        let root = self.pick(a.vault.as_deref())?;
        let canonical = fileops::canonical_root(&root.path)?;
        let target = self.target(root, "append_note")?;
        // Held to the end: two appends of this server do not run into each other.
        let mut conn = root.conn.lock().map_err(|_| "index is unavailable")?;
        let mut written = match goal {
            Some(note) => {
                let path = note_for(&target, &mut conn, root, &canonical, note)?;
                append_to(&target, &canonical, &path, &a.text)?;
                Written {
                    path,
                    created: false,
                    review: None,
                }
            }
            None => append_daily(
                &target,
                &canonical,
                &a.text,
                &chrono::Local::now().fixed_offset(),
            )?,
        };
        written.review = Review::of(&target);
        // The next search sees the text.
        rescan(&target, &mut conn, root)?;
        serde_json::to_string_pretty(&written).map_err(|e| e.to_string())
    }

    #[tool(
        description = "Sets one frontmatter property of an existing note and returns {path, key, value}. `value` is a string, a number, a boolean or a list of strings. Only that entry changes: it is replaced, or added when missing (a note without frontmatter gets one). Frontmatter that is not a valid YAML mapping, or that holds the key twice, is an error. Hidden folders (starting with `.`) and paths outside the vault are refused.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true
        )
    )]
    fn set_property(&self, Parameters(a): Parameters<SetPropertyArgs>) -> Result<String, String> {
        let root = self.pick(a.vault.as_deref())?;
        let canonical = fileops::canonical_root(&root.path)?;
        let target = self.target(root, "set_property")?;
        // Held to the end: two writes of this server do not run into each other.
        let mut conn = root.conn.lock().map_err(|_| "index is unavailable")?;
        let path = note_for(&target, &mut conn, root, &canonical, &a.note)?;
        set_in(&target, &canonical, &path, &a.key, &a.value)?;
        // The next query sees the value.
        rescan(&target, &mut conn, root)?;
        serde_json::to_string_pretty(&PropertySet {
            path,
            key: a.key,
            value: a.value,
            review: Review::of(&target),
        })
        .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests;
