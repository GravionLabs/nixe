//! The write tools of `nixe mcp` (#789), offered only with `--allow-write`: `create_note`. Every
//! write goes through the guard of this module and through `Target`: vault-relative note paths
//! only, nothing outside the vault root (symlinks resolved), no path component that starts with
//! `.` (Git internals, vault configuration, agent scripts and settings), nothing above
//! `write::MAX_BYTES`, and an existing file is never replaced.

use std::fs;
use std::path::{Path, PathBuf};

use rmcp::handler::server::wrapper::Parameters;
use rmcp::{schemars, tool, tool_router};
use serde::{Deserialize, Serialize};

use crate::index::scan;
use crate::mcp::{refuse_outside, VaultServer};
use crate::{cli_write, daily, fileops, write};

/// Where a write lands. Only the working tree of the vault for now; `--review-branch` (#795)
/// adds a second target without touching the tools.
pub(crate) enum Target {
    WorkingTree,
}

impl Target {
    /// Creates the note `rel` (vault-relative) below `root` with `content` and returns its
    /// normalised vault-relative path. Fails, writing nothing, when the guard refuses the path or
    /// the content, or when a file of that name exists.
    pub(crate) fn create(&self, root: &Path, rel: &str, content: &str) -> Result<String, String> {
        match self {
            Target::WorkingTree => create_in_tree(root, rel, content),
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
            format!("{rel}: {}", e.rsplit(": ").next().unwrap_or(&e))
        }
    })?;
    if !content.is_empty() {
        // Against the empty text: a writer that filled the new file meanwhile is not overwritten.
        write::replace_text_file(&root, &abs, "", content)
            .map_err(|e| format!("{rel}: {}", e.rsplit(": ").next().unwrap_or(&e)))?;
    }
    Ok(rel)
}

/// The text of `template` (a name or a vault-relative path of a note in the template folder).
fn template_text(root: &Path, template: &str) -> Result<String, String> {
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

#[derive(Serialize)]
struct Created {
    path: String,
    created: bool,
}

impl VaultServer {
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
        let name = cli_write::note_file_name(&a.title).map_err(|e| match e {
            crate::cli::CliError::Usage(m) | crate::cli::CliError::Failed(m) => m,
        })?;
        let folder = match a.folder {
            Some(f) => {
                refuse_outside(&f)?;
                f
            }
            None => cli_write::default_folder(&canonical),
        };
        let folder = folder.trim_matches(['/', '\\']);
        let rel = if folder.is_empty() {
            name.clone()
        } else {
            format!("{folder}/{name}")
        };
        // The guard runs before the template is read and before anything is created.
        resolve(&canonical, &checked_rel(&rel)?)?;
        let title = name.strip_suffix(".md").unwrap_or(&name);
        let template = match a.template.as_deref() {
            Some(t) => Some(daily::expand_template(
                &template_text(&canonical, t)?,
                title,
                &chrono::Local::now().fixed_offset(),
            )),
            None => None,
        };
        let text = note_text(template, a.content.as_deref());
        let path = Target::WorkingTree.create(&canonical, &rel, &text)?;
        // The next search sees the note.
        {
            let mut conn = root.conn.lock().map_err(|_| "index is unavailable")?;
            scan(&mut conn, &root.path, |_| {}).map_err(|e| format!("index: {e}"))?;
        }
        serde_json::to_string_pretty(&Created {
            path,
            created: true,
        })
        .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn the_guard_refuses_paths_outside_hidden_parts_and_non_notes() {
        for bad in [
            "../x/A.md",
            "/abs/A.md",
            "C:\\x\\A.md",
            "a:b/A.md",
            ".git/A.md",
            ".nixe/A.md",
            ".obsidian/A.md",
            ".agents/scripts/A.md",
            ".claude/A.md",
            "a/.hidden/A.md",
            ".A.md",
            "A.txt",
            "A",
            ".md",
            "",
        ] {
            assert!(checked_rel(bad).is_err(), "{bad}");
        }
        assert_eq!(checked_rel("./a//b\\A.md").unwrap(), "a/b/A.md");
        assert_eq!(checked_rel("A.MD").unwrap(), "A.MD");
    }

    #[test]
    fn content_above_the_limit_is_refused() {
        assert!(check_size(&"x".repeat(write::MAX_BYTES)).is_ok());
        assert!(check_size(&"x".repeat(write::MAX_BYTES + 1)).is_err());
    }

    #[test]
    fn create_writes_a_new_note_and_its_folder() {
        let dir = TestDir::new("nixe-mcp-write-new-");
        let rel = Target::WorkingTree
            .create(&dir, "a/b/Idea.md", "text\n")
            .unwrap();
        assert_eq!(rel, "a/b/Idea.md");
        assert_eq!(
            fs::read_to_string(dir.join("a/b/Idea.md")).unwrap(),
            "text\n"
        );
        Target::WorkingTree.create(&dir, "Empty.md", "").unwrap();
        assert_eq!(fs::read_to_string(dir.join("Empty.md")).unwrap(), "");
    }

    #[test]
    fn create_never_replaces_a_file() {
        let dir = TestDir::new("nixe-mcp-write-exists-");
        fs::write(dir.join("Idea.md"), "old").unwrap();
        let err = Target::WorkingTree
            .create(&dir, "Idea.md", "new")
            .unwrap_err();
        assert!(err.contains("Idea.md") && err.contains("exists"), "{err}");
        assert!(!err.contains(&*dir.to_string_lossy()), "{err}");
        assert_eq!(fs::read_to_string(dir.join("Idea.md")).unwrap(), "old");
    }

    #[test]
    fn create_refuses_a_hidden_path_and_creates_nothing() {
        let dir = TestDir::new("nixe-mcp-write-hidden-");
        for rel in [".git/A.md", "a/.hidden/A.md", "../A.md"] {
            assert!(Target::WorkingTree.create(&dir, rel, "x").is_err(), "{rel}");
        }
        assert_eq!(fs::read_dir(&*dir).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn create_refuses_a_symlink_out_of_the_vault_or_into_a_hidden_folder() {
        let base = TestDir::new("nixe-mcp-write-link-");
        let (vault, outside) = (base.join("vault"), base.join("outside"));
        fs::create_dir_all(vault.join(".git")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, vault.join("out")).unwrap();
        std::os::unix::fs::symlink(vault.join(".git"), vault.join("git")).unwrap();
        for rel in ["out/A.md", "out/new/A.md", "git/A.md"] {
            assert!(
                Target::WorkingTree.create(&vault, rel, "x").is_err(),
                "{rel}"
            );
        }
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
        assert_eq!(fs::read_dir(vault.join(".git")).unwrap().count(), 0);
    }

    #[test]
    fn a_template_must_lie_in_the_template_folder() {
        let dir = TestDir::new("nixe-mcp-write-template-");
        fs::create_dir_all(dir.join(".obsidian")).unwrap();
        fs::create_dir_all(dir.join("Templates")).unwrap();
        fs::write(
            dir.join(".obsidian/templates.json"),
            r#"{"folder": "Templates"}"#,
        )
        .unwrap();
        fs::write(dir.join("Templates/Meeting.md"), "# {{title}}\n").unwrap();
        fs::write(dir.join("Other.md"), "other").unwrap();
        assert_eq!(template_text(&dir, "Meeting").unwrap(), "# {{title}}\n");
        assert_eq!(
            template_text(&dir, "Templates/Meeting.md").unwrap(),
            "# {{title}}\n"
        );
        for bad in ["Other", "../Other", "/Other", "Notes/Other", "Missing"] {
            assert!(template_text(&dir, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_note_text_is_the_template_then_the_content() {
        assert_eq!(note_text(Some("# T".into()), Some("body")), "# T\nbody\n");
        assert_eq!(note_text(Some("# T\n".into()), None), "# T\n");
        assert_eq!(note_text(None, Some("body")), "body");
        assert_eq!(note_text(None, None), "");
    }
}
