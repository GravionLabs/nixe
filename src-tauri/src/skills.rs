//! The skills of the vault (#1120): `.agents/skills/*/SKILL.md` and `.claude/skills/*/SKILL.md`,
//! one level, with the `source` of `skills-lock.json`. Read only.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::Path;

use agent_scripts::format;
use serde::Serialize;
use tauri::State;

use crate::command_error::CommandError;
use crate::AppState;

/// The folders of the skills, relative to the vault root. A skill found in both is listed once, from
/// the first.
const SKILL_DIRS: [&str; 2] = [".agents/skills", ".claude/skills"];

/// A `SKILL.md` larger than this is not read; the skill is listed with an error.
const MAX_SKILL_BYTES: u64 = 1024 * 1024;

/// One skill of the vault.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    /// The `name` of the frontmatter, else the folder name.
    pub name: String,
    pub description: Option<String>,
    pub argument_hint: Option<String>,
    /// The `source` of the entry in `skills-lock.json`; `None` for a local skill.
    pub source: Option<String>,
    /// Vault-relative, `/`-separated path of `SKILL.md`.
    pub file: String,
    /// Vault-relative path of `EXAMPLES.md` in the skill folder.
    pub examples: Option<String>,
    /// Why the frontmatter cannot be used.
    pub error: Option<String>,
}

/// The `source` per skill name of `skills-lock.json`; empty when the lock is missing or unreadable.
fn lock_sources(vault: &Path) -> BTreeMap<String, String> {
    let Ok(text) = fs::read_to_string(vault.join("skills-lock.json")) else {
        return BTreeMap::new();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return BTreeMap::new();
    };
    let mut sources = BTreeMap::new();
    if let Some(skills) = value.get("skills").and_then(|s| s.as_object()) {
        for (name, entry) in skills {
            if let Some(source) = entry.get("source").and_then(|s| s.as_str()) {
                sources.insert(name.clone(), source.to_owned());
            }
        }
    }
    sources
}

/// The frontmatter fields of a `SKILL.md`: `(name, description, argument-hint)`.
type Fields = (Option<String>, Option<String>, Option<String>);

fn read_fields(path: &Path) -> Result<Fields, String> {
    let mut text = String::new();
    fs::File::open(path)
        .and_then(|f| f.take(MAX_SKILL_BYTES + 1).read_to_string(&mut text))
        .map_err(|e| format!("cannot read SKILL.md: {e}"))?;
    if text.len() as u64 > MAX_SKILL_BYTES {
        return Err("SKILL.md is too large".into());
    }
    let (front, _) = format::split_frontmatter(&text).map_err(|e| format!("frontmatter {e}"))?;
    let value: serde_yaml_ng::Value = serde_yaml_ng::from_str(front)
        .map_err(|e| format!("frontmatter is not valid YAML: {e}"))?;
    let serde_yaml_ng::Value::Mapping(map) = value else {
        return Err("frontmatter is not a mapping of keys to values".into());
    };
    let field = |key: &str| {
        map.get(key)
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
    };
    Ok((field("name"), field("description"), field("argument-hint")))
}

/// The skills of `vault`, sorted by name. A broken skill is listed with `error`.
pub fn list_with(vault: &Path) -> Vec<SkillInfo> {
    let sources = lock_sources(vault);
    let mut seen = std::collections::BTreeSet::new();
    let mut skills = Vec::new();
    for dir in SKILL_DIRS {
        let Ok(entries) = fs::read_dir(vault.join(dir)) else {
            continue;
        };
        let mut folders: Vec<String> = entries
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| !n.starts_with('.'))
            .collect();
        folders.sort();
        for folder in folders {
            // `is_file` follows a link.
            let skill_md = vault.join(dir).join(&folder).join("SKILL.md");
            if !skill_md.is_file() {
                continue;
            }
            // The same folder behind a link, or a copy: the name decides.
            if !seen.insert(folder.clone()) {
                continue;
            }
            let (fields, error) = match read_fields(&skill_md) {
                Ok(fields) => (fields, None),
                Err(e) => ((None, None, None), Some(e)),
            };
            let (name, description, argument_hint) = fields;
            let error = error.or_else(|| {
                description
                    .is_none()
                    .then(|| "the frontmatter has no description".to_owned())
            });
            let name = name.unwrap_or_else(|| folder.clone());
            let examples = vault
                .join(dir)
                .join(&folder)
                .join("EXAMPLES.md")
                .is_file()
                .then(|| format!("{dir}/{folder}/EXAMPLES.md"));
            skills.push(SkillInfo {
                source: sources.get(&folder).or_else(|| sources.get(&name)).cloned(),
                name,
                description,
                argument_hint,
                file: format!("{dir}/{folder}/SKILL.md"),
                examples,
                error,
            });
        }
    }
    skills.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then(a.file.cmp(&b.file))
    });
    skills
}

/// The skills of the open vault; none without a vault.
#[tauri::command]
pub async fn skills_list(state: State<'_, AppState>) -> Result<Vec<SkillInfo>, CommandError> {
    let Ok(vault) = crate::commands::files::vault_root_of(&state) else {
        return Ok(Vec::new());
    };
    crate::command_error::blocking(move || Ok::<_, String>(list_with(&vault))).await
}

/// An agent that can run a skill (#1122). Like `terminal::PRESETS` the table is data: a new agent is a
/// new entry. The user picks an entry; no program or template is ever typed.
#[derive(Debug, Clone, Copy)]
pub struct SkillAgent {
    pub id: &'static str,
    pub label: &'static str,
    pub program: &'static str,
    /// The arguments before the prompt of an interactive start with an initial prompt; read by the start of a skill (#1123).
    #[allow(dead_code)]
    pub prompt_args: &'static [&'static str],
    /// The prefix of a skill name in a prompt: `/` or `$`.
    pub skill_prefix: &'static str,
    pub install_hint: &'static str,
}

pub const SKILL_AGENTS: &[SkillAgent] = &[
    SkillAgent {
        id: "claude",
        label: "Claude Code",
        program: "claude",
        prompt_args: &[],
        skill_prefix: "/",
        install_hint: "Install Claude Code from https://docs.claude.com/en/docs/claude-code and make sure `claude` is on your PATH.",
    },
    SkillAgent {
        id: "copilot",
        label: "GitHub Copilot CLI",
        program: "copilot",
        prompt_args: &["-i"],
        skill_prefix: "/",
        install_hint: "Install GitHub Copilot CLI from https://github.com/features/copilot/cli and make sure `copilot` is on your PATH.",
    },
    SkillAgent {
        id: "opencode",
        label: "OpenCode",
        program: "opencode",
        prompt_args: &["--prompt"],
        skill_prefix: "/",
        install_hint: "Install OpenCode from https://opencode.ai and make sure `opencode` is on your PATH.",
    },
    SkillAgent {
        id: "codex",
        label: "Codex CLI",
        program: "codex",
        prompt_args: &[],
        skill_prefix: "$",
        install_hint: "Install Codex CLI from https://developers.openai.com/codex/cli and make sure `codex` is on your PATH.",
    },
];

/// One agent of the table with whether its program is on the `PATH`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillAgentInfo {
    pub id: String,
    pub label: String,
    pub program: String,
    pub install_hint: String,
    /// `/` or `$`: what a prompt puts before the name of a skill.
    pub skill_prefix: String,
    pub available: bool,
}

/// The table with `available` looked up in `path`.
pub fn agents_with(path: Option<&std::ffi::OsStr>) -> Vec<SkillAgentInfo> {
    SKILL_AGENTS
        .iter()
        .map(|a| SkillAgentInfo {
            id: a.id.to_owned(),
            label: a.label.to_owned(),
            program: a.program.to_owned(),
            install_hint: a.install_hint.to_owned(),
            skill_prefix: a.skill_prefix.to_owned(),
            available: crate::terminal::find_program(a.program, path).is_some(),
        })
        .collect()
}

/// The prompt that calls the skill `name` in the syntax of `agent`: `/name args` or `$name args`.
/// `args` is trimmed; without arguments the prompt is the bare reference.
#[allow(dead_code)] // the start of a skill calls it (#1123)
pub fn skill_prompt(agent: &str, name: &str, args: &str) -> Result<String, String> {
    let entry = SKILL_AGENTS
        .iter()
        .find(|a| a.id == agent)
        .ok_or_else(|| format!("unknown agent for skills: {agent}"))?;
    let args = args.trim();
    Ok(if args.is_empty() {
        format!("{}{name}", entry.skill_prefix)
    } else {
        format!("{}{name} {args}", entry.skill_prefix)
    })
}

/// The agents of the table and whether each is installed.
#[tauri::command]
pub async fn skill_agents() -> Result<Vec<SkillAgentInfo>, CommandError> {
    crate::command_error::blocking(move || {
        Ok::<_, String>(agents_with(crate::terminal::lookup_path().as_deref()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn write(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn skill(name: &str) -> String {
        format!("---\nname: {name}\ndescription: Does {name}\nargument-hint: <note>\n---\nBody\n")
    }

    #[test]
    fn lists_skills_of_both_folders_sorted() {
        let dir = TestDir::new("nixe-skills-");
        write(&dir, ".agents/skills/zeta/SKILL.md", &skill("zeta"));
        write(&dir, ".claude/skills/alpha/SKILL.md", &skill("alpha"));
        let list = list_with(&dir);
        let names: Vec<_> = list.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["alpha", "zeta"]);
        assert_eq!(list[0].description.as_deref(), Some("Does alpha"));
        assert_eq!(list[0].argument_hint.as_deref(), Some("<note>"));
        assert_eq!(list[0].file, ".claude/skills/alpha/SKILL.md");
        assert_eq!(list[0].source, None);
        assert_eq!(list[0].error, None);
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_skill_is_listed_once() {
        let dir = TestDir::new("nixe-skills-");
        write(&dir, ".agents/skills/vault/SKILL.md", &skill("vault"));
        fs::create_dir_all(dir.join(".claude/skills")).unwrap();
        std::os::unix::fs::symlink(
            "../../.agents/skills/vault",
            dir.join(".claude/skills/vault"),
        )
        .unwrap();
        let list = list_with(&dir);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].file, ".agents/skills/vault/SKILL.md");
    }

    #[test]
    fn source_comes_from_the_lock() {
        let dir = TestDir::new("nixe-skills-");
        write(&dir, ".agents/skills/vault/SKILL.md", &skill("vault"));
        write(&dir, ".agents/skills/mine/SKILL.md", &skill("mine"));
        write(
            &dir,
            "skills-lock.json",
            r#"{"version":1,"skills":{"vault":{"source":"GravionLabs/nixe","sourceType":"github"}}}"#,
        );
        let list = list_with(&dir);
        assert_eq!(list[0].name, "mine");
        assert_eq!(list[0].source, None);
        assert_eq!(list[1].source.as_deref(), Some("GravionLabs/nixe"));
    }

    #[test]
    fn an_unreadable_lock_is_no_lock() {
        let dir = TestDir::new("nixe-skills-");
        write(&dir, ".agents/skills/vault/SKILL.md", &skill("vault"));
        write(&dir, "skills-lock.json", "{ not json");
        assert_eq!(list_with(&dir)[0].source, None);
    }

    #[test]
    fn examples_name_the_file_when_present() {
        let dir = TestDir::new("nixe-skills-");
        write(&dir, ".agents/skills/a/SKILL.md", &skill("a"));
        write(&dir, ".agents/skills/a/EXAMPLES.md", "x");
        write(&dir, ".agents/skills/b/SKILL.md", &skill("b"));
        let list = list_with(&dir);
        assert_eq!(
            list[0].examples.as_deref(),
            Some(".agents/skills/a/EXAMPLES.md")
        );
        assert_eq!(list[1].examples, None);
    }

    #[test]
    fn a_broken_skill_is_listed_with_an_error_and_a_folder_without_skill_md_is_skipped() {
        let dir = TestDir::new("nixe-skills-");
        write(&dir, ".agents/skills/plain/SKILL.md", "no frontmatter\n");
        write(
            &dir,
            ".agents/skills/nodesc/SKILL.md",
            "---\nname: nodesc\n---\n",
        );
        write(&dir, ".agents/skills/empty/README.md", "x");
        let list = list_with(&dir);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "nodesc");
        assert!(list[0].error.is_some());
        assert_eq!(list[1].name, "plain");
        assert!(list[1].error.is_some());
        assert_eq!(list[1].description, None);
    }

    #[test]
    fn the_name_falls_back_to_the_folder() {
        let dir = TestDir::new("nixe-skills-");
        write(
            &dir,
            ".agents/skills/folder/SKILL.md",
            "---\ndescription: d\n---\n",
        );
        assert_eq!(list_with(&dir)[0].name, "folder");
    }

    #[test]
    fn a_huge_skill_md_is_listed_with_an_error() {
        let dir = TestDir::new("nixe-skills-");
        let big = format!(
            "---\ndescription: d\n---\n{}",
            "x".repeat(MAX_SKILL_BYTES as usize)
        );
        write(&dir, ".agents/skills/big/SKILL.md", &big);
        write(&dir, ".agents/skills/ok/SKILL.md", &skill("ok"));
        let list = list_with(&dir);
        assert_eq!(list.len(), 2);
        assert!(list[0].error.is_some());
    }

    #[test]
    fn no_skill_folders_give_an_empty_list() {
        let dir = TestDir::new("nixe-skills-");
        assert!(list_with(&dir).is_empty());
    }

    #[test]
    fn the_table_has_the_four_agents_with_unique_ids() {
        let ids: Vec<_> = SKILL_AGENTS.iter().map(|a| a.id).collect();
        assert_eq!(ids, ["claude", "copilot", "opencode", "codex"]);
    }

    #[test]
    fn skill_prompt_claude() {
        assert_eq!(
            skill_prompt("claude", "vault-clip", "https://x").unwrap(),
            "/vault-clip https://x"
        );
    }

    #[test]
    fn skill_prompt_copilot() {
        assert_eq!(
            skill_prompt("copilot", "vault-clip", "a b").unwrap(),
            "/vault-clip a b"
        );
    }

    #[test]
    fn skill_prompt_opencode() {
        assert_eq!(
            skill_prompt("opencode", "vault-clip", "a").unwrap(),
            "/vault-clip a"
        );
    }

    #[test]
    fn skill_prompt_codex_uses_a_dollar() {
        assert_eq!(
            skill_prompt("codex", "vault-clip", "a").unwrap(),
            "$vault-clip a"
        );
    }

    #[test]
    fn skill_prompt_without_args_is_the_bare_reference() {
        assert_eq!(skill_prompt("claude", "x", "  ").unwrap(), "/x");
    }

    #[test]
    fn skill_prompt_refuses_an_unknown_agent() {
        assert!(skill_prompt("bash", "x", "").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn available_follows_the_path() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new("nixe-skill-agents-");
        let bin = dir.join("opencode");
        fs::write(&bin, "#!/bin/sh\n").unwrap();
        fs::set_permissions(&bin, fs::Permissions::from_mode(0o755)).unwrap();
        let path = std::env::join_paths([&*dir]).unwrap();
        let list = agents_with(Some(&path));
        let on: Vec<_> = list
            .iter()
            .filter(|a| a.available)
            .map(|a| a.id.as_str())
            .collect();
        assert_eq!(on, ["opencode"]);
        assert!(agents_with(None).iter().all(|a| !a.available));
    }
}
