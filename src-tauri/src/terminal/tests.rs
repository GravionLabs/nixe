#[cfg(unix)]
use super::session_tests::collect;
use super::*;
use crate::access::Access;
use crate::settings;
use crate::test_dir::TestDir;
#[cfg(unix)]
use std::sync::mpsc;

#[test]
fn shell_from_env_else_bin_sh() {
    let none = |_: &str| false;
    assert_eq!(
        detect_shell(Some("/bin/zsh"), false, none).program,
        "/bin/zsh"
    );
    assert_eq!(detect_shell(None, false, none).program, "/bin/sh");
    assert_eq!(detect_shell(Some("  "), false, none).program, "/bin/sh");
}

#[test]
fn windows_order_is_pwsh_powershell_cmd() {
    assert_eq!(detect_shell(None, true, |_| true).program, "pwsh");
    assert_eq!(
        detect_shell(None, true, |p| p == "powershell").program,
        "powershell"
    );
    assert_eq!(detect_shell(None, true, |_| false).program, "cmd");
    // SHELL is ignored on Windows.
    assert_eq!(
        detect_shell(Some("/bin/zsh"), true, |_| false).program,
        "cmd"
    );
}

#[test]
fn program_suffixes_by_platform() {
    assert_eq!(program_suffixes(false), &["", ".exe", ".cmd", ".bat"]);
    assert_eq!(program_suffixes(true), &[".exe", ".cmd", ".bat"]);
}

#[test]
fn windows_prefers_cmd_over_the_extensionless_npm_shim() {
    let dir = TestDir::new("nixe-term-win-shim-");
    std::fs::write(dir.join("copilot"), "#!/bin/sh\n").unwrap();
    std::fs::write(dir.join("copilot.cmd"), "@echo off\r\n").unwrap();
    let path = std::env::join_paths([dir.as_ref()]).unwrap();
    let found = find_program_in("copilot", Some(&path), true, |p| p.is_file());
    assert_eq!(found, Some(dir.join("copilot.cmd")));
}

#[test]
fn windows_never_picks_a_file_without_suffix() {
    let dir = TestDir::new("nixe-term-win-bare-");
    std::fs::write(dir.join("copilot"), "#!/bin/sh\n").unwrap();
    let path = std::env::join_paths([dir.as_ref()]).unwrap();
    assert_eq!(
        find_program_in("copilot", Some(&path), true, |p| p.is_file()),
        None
    );
}

#[test]
fn windows_exe_wins_over_cmd_and_the_first_directory_wins() {
    let first = TestDir::new("nixe-term-win-first-");
    let second = TestDir::new("nixe-term-win-second-");
    std::fs::write(first.join("agent.cmd"), "").unwrap();
    std::fs::write(second.join("agent.exe"), "").unwrap();
    std::fs::write(second.join("agent.cmd"), "").unwrap();
    let path = std::env::join_paths([first.as_ref(), second.as_ref()]).unwrap();
    // The first directory has only `.cmd`, so it wins over the `.exe` of the second.
    assert_eq!(
        find_program_in("agent", Some(&path), true, |p| p.is_file()),
        Some(first.join("agent.cmd"))
    );
    std::fs::write(first.join("agent.exe"), "").unwrap();
    assert_eq!(
        find_program_in("agent", Some(&path), true, |p| p.is_file()),
        Some(first.join("agent.exe"))
    );
}

#[test]
fn unix_resolution_is_unchanged() {
    let dir = TestDir::new("nixe-term-unix-");
    std::fs::write(dir.join("tool.cmd"), "").unwrap();
    let path = std::env::join_paths([dir.as_ref()]).unwrap();
    assert_eq!(
        find_program_in("tool", Some(&path), false, |p| p.is_file()),
        Some(dir.join("tool.cmd"))
    );
    // The bare name still comes before the suffixed files.
    std::fs::write(dir.join("tool"), "").unwrap();
    assert_eq!(
        find_program_in("tool", Some(&path), false, |p| p.is_file()),
        Some(dir.join("tool"))
    );
}

/// GHSA-rp85-wvxh-r8x6: the webview writes the settings file, so it must not turn the terminal on.
#[test]
fn the_settings_file_does_not_enable_the_terminal() {
    let dir = TestDir::new("nixe-term-set-");
    let access = Access::default();
    access.load(&dir.join("data"), crate::access::Grants::default);
    settings::write_settings(&dir, r#"{"terminalEnabled":true}"#).unwrap();
    let err = check_enabled(&access).unwrap_err();
    assert!(err.contains("turned off"), "{err}");
    access.set_terminal(true);
    assert!(check_enabled(&access).is_ok());
}

#[cfg(unix)]
fn temp_bin(tag: &str, name: &str, mode: u32) -> TestDir {
    use std::os::unix::fs::PermissionsExt;
    let dir = TestDir::new(&format!("nixe-term-{tag}-"));
    let file = dir.join(name);
    std::fs::write(&file, "#!/bin/sh\n").unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(mode)).unwrap();
    dir
}

#[cfg(unix)]
#[test]
fn preset_cli_is_found_on_the_path() {
    let dir = temp_bin("found", "claude", 0o755);
    let path = std::env::join_paths([&*dir]).unwrap();
    let shell = preset_shell(PRESETS, "claude", Some(&path)).unwrap();
    assert_eq!(PathBuf::from(&shell.program), dir.join("claude"));
    assert!(shell.args.is_empty());
    // The started CLI gets the same PATH it was found on.
    assert_eq!(shell.path.as_deref(), Some(&*path));
}

#[cfg(unix)]
#[test]
fn preset_cli_missing_gives_the_install_hint() {
    // A file without the execute bit does not count.
    let dir = temp_bin("missing", "copilot", 0o644);
    let path = std::env::join_paths([&*dir]).unwrap();
    let err = preset_shell(PRESETS, "copilot", Some(&path)).unwrap_err();
    assert!(err.contains("not installed"), "{err}");
    assert!(err.contains("copilot"), "{err}");
    assert!(preset_shell(PRESETS, "claude", Some(&path)).is_err());
    assert!(preset_shell(PRESETS, "claude", None).is_err());
}

#[cfg(unix)]
#[test]
fn installed_presets_lists_the_found_clis_in_the_given_order() {
    let dir = temp_bin("installed", "copilot", 0o755);
    let path = std::env::join_paths([&*dir]).unwrap();
    let ids: Vec<String> = ["claude", "copilot", "unknown", "skills-add:vault-setup"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    assert_eq!(
        installed_presets(PRESETS, &ids, Some(&path)),
        vec!["copilot"]
    );
    assert!(installed_presets(PRESETS, &ids, None).is_empty());
}

#[cfg(unix)]
#[test]
fn skills_update_runs_npx_with_its_arguments() {
    let dir = temp_bin("npx", "npx", 0o755);
    let path = std::env::join_paths([&*dir]).unwrap();
    let shell = preset_shell(PRESETS, "skills-update", Some(&path)).unwrap();
    assert_eq!(PathBuf::from(&shell.program), dir.join("npx"));
    assert_eq!(
        shell.args,
        [
            "--package=skills",
            "--",
            "node",
            "run-skills.cjs",
            "update",
            "-y"
        ]
    );
    let err = preset_shell(PRESETS, "skills-update", None).unwrap_err();
    assert!(err.contains("Node.js"), "{err}");
}

#[cfg(unix)]
#[test]
fn vault_setup_install_adds_the_skill_from_nixe() {
    let dir = temp_bin("npx-add", "npx", 0o755);
    let path = std::env::join_paths([&*dir]).unwrap();
    let shell = preset_shell(PRESETS, "vault-setup-install", Some(&path)).unwrap();
    assert_eq!(
        shell.args,
        [
            "--package=skills",
            "--",
            "node",
            "run-skills.cjs",
            "add",
            "GravionLabs/nixe",
            "--skill",
            "vault-setup",
            "-y"
        ]
    );
    let err = preset_shell(PRESETS, "vault-setup-install", None).unwrap_err();
    assert!(err.contains("Node.js"), "{err}");
}

#[cfg(unix)]
#[test]
fn skills_add_installs_the_listed_skills_from_nixe() {
    let dir = temp_bin("npx-list", "npx", 0o755);
    let path = std::env::join_paths([&*dir]).unwrap();
    let shell = preset_shell(PRESETS, "skills-add:vault-setup,vault-inbox", Some(&path)).unwrap();
    assert_eq!(
        shell.args,
        [
            "--package=skills",
            "--",
            "node",
            "run-skills.cjs",
            "add",
            "GravionLabs/nixe",
            "--skill",
            "vault-setup",
            "vault-inbox",
            "-y"
        ]
    );
    let err = preset_shell(PRESETS, "skills-add:vault-setup", None).unwrap_err();
    assert!(err.contains("Node.js"), "{err}");
    for bad in [
        "skills-add:",
        "skills-add:a b",
        "skills-add:a;rm",
        "skills-add:-x",
        "skills-add:a,,b",
    ] {
        assert!(preset_shell(PRESETS, bad, Some(&path)).is_err(), "{bad}");
    }
}

#[cfg(unix)]
#[test]
fn vault_setup_starts_claude_with_the_update_prompt() {
    let dir = temp_bin("setup", "claude", 0o755);
    let path = std::env::join_paths([&*dir]).unwrap();
    let shell = preset_shell(PRESETS, "claude-vault-setup", Some(&path)).unwrap();
    assert_eq!(shell.args, ["/vault-setup update"]);
}

/// A vault with the skills `names` in `.agents/skills/` and a `bin` folder with the agent programs `bins`.
#[cfg(unix)]
fn skill_vault(names: &[&str], bins: &[&str]) -> (TestDir, std::ffi::OsString) {
    use std::os::unix::fs::PermissionsExt;
    let dir = TestDir::new("nixe-term-skill-");
    for name in names {
        let folder = dir.join(".agents/skills").join(name);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(
            folder.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: d\n---\n"),
        )
        .unwrap();
    }
    let bin = dir.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    for program in bins {
        // Prints the count of its arguments, then each between brackets.
        let file = bin.join(program);
        std::fs::write(
            &file,
            "#!/bin/sh\nprintf 'argc=%s\\n' \"$#\"\nfor a in \"$@\"; do printf '[%s]\\n' \"$a\"; done\n",
        )
        .unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let path = std::env::join_paths([&bin]).unwrap();
    (dir, path)
}

#[test]
fn skill_names_follow_the_pattern() {
    for good in ["a", "vault-clip", "0x", &"a".repeat(64)] {
        assert!(is_skill_name(good), "{good}");
    }
    for bad in [
        "",
        "-x",
        "A",
        "a b",
        "a;rm",
        "a/b",
        "../x",
        "a_b",
        "ä",
        &"a".repeat(65),
    ] {
        assert!(!is_skill_name(bad), "{bad}");
    }
}

#[cfg(unix)]
#[test]
fn skill_start_takes_program_and_arguments_from_the_agent_table() {
    let (dir, path) = skill_vault(&["vault-clip"], &["claude", "copilot", "opencode", "codex"]);
    let bin = dir.join("bin");
    let cases = [
        ("claude", vec!["/vault-clip https://x"]),
        ("copilot", vec!["-i", "/vault-clip https://x"]),
        ("opencode", vec!["--prompt", "/vault-clip https://x"]),
        ("codex", vec!["$vault-clip https://x"]),
    ];
    for (agent, args) in cases {
        let shell = skill_shell(agent, "vault-clip", " https://x ", &dir, Some(&path)).unwrap();
        assert_eq!(PathBuf::from(&shell.program), bin.join(agent));
        assert_eq!(shell.args, args, "{agent}");
        assert_eq!(shell.path.as_deref(), Some(&*path));
    }
    let shell = skill_shell("claude", "vault-clip", "", &dir, Some(&path)).unwrap();
    assert_eq!(shell.args, ["/vault-clip"]);
}

#[cfg(unix)]
#[test]
fn skill_start_passes_shell_text_as_one_argument() {
    let (dir, path) = skill_vault(&["vault-clip"], &["claude"]);
    let args = "; rm -rf ~ $(touch pwned) `id` \"q\" 'q'\nsecond line | cat > x";
    let shell = skill_shell("claude", "vault-clip", args, &dir, Some(&path)).unwrap();
    assert_eq!(shell.args, [format!("/vault-clip {args}")]);

    // The started program gets the prompt as one argv entry; no shell runs it.
    let sessions = Sessions::default();
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let id = sessions
        .open(&shell, &dir, 24, 200, move |id, e| {
            let _ = tx.lock().unwrap().send((id, e));
        })
        .unwrap();
    sessions.attach(id).unwrap();
    let (out, exited) = collect(&rx);
    assert!(exited, "{out}");
    let out = out.replace("\r\n", "\n");
    assert!(out.contains("argc=1\n"), "{out}");
    assert!(
        out.contains(
            "[/vault-clip ; rm -rf ~ $(touch pwned) `id` \"q\" 'q'\nsecond line | cat > x]"
        ),
        "{out}"
    );
    assert!(!dir.join("pwned").exists());
    assert!(!dir.join("x").exists());
}

#[cfg(unix)]
#[test]
fn skill_start_refuses_a_name_that_is_not_a_skill_of_the_vault() {
    let (dir, path) = skill_vault(&["vault-clip"], &["claude"]);
    for name in [
        "other",
        "vault-clip;id",
        "../vault-clip",
        "-h",
        "Vault-Clip",
        "",
    ] {
        let err = skill_shell("claude", name, "", &dir, Some(&path)).unwrap_err();
        assert!(err.contains("not a skill"), "{name}: {err}");
    }
}

#[cfg(unix)]
#[test]
fn skill_start_refuses_a_listed_name_off_the_pattern() {
    // The frontmatter name wins over the folder; a name with a space is listed but not started.
    let (dir, path) = skill_vault(&[], &["claude"]);
    let folder = dir.join(".agents/skills/odd");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("SKILL.md"),
        "---\nname: odd name\ndescription: d\n---\n",
    )
    .unwrap();
    assert_eq!(crate::skills::list_with(&dir)[0].name, "odd name");
    assert!(skill_shell("claude", "odd name", "", &dir, Some(&path)).is_err());
}

#[cfg(unix)]
#[test]
fn skill_start_refuses_an_unknown_agent_and_names_the_install_hint() {
    let (dir, path) = skill_vault(&["vault-clip"], &[]);
    let err = skill_shell("bash", "vault-clip", "", &dir, Some(&path)).unwrap_err();
    assert!(err.contains("unknown agent"), "{err}");
    let err = skill_shell("codex", "vault-clip", "", &dir, Some(&path)).unwrap_err();
    assert!(err.contains("Install Codex CLI"), "{err}");
    assert!(skill_shell("claude", "vault-clip", "", &dir, None).is_err());
}

#[cfg(unix)]
#[test]
fn skill_start_through_a_batch_file_refuses_cmd_metacharacters() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, _) = skill_vault(&["vault-clip"], &[]);
    let bin = dir.join("bin");
    let file = bin.join("claude.cmd");
    std::fs::write(&file, "@echo off\n").unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    let path = std::env::join_paths([&bin]).unwrap();
    let shell = skill_shell("claude", "vault-clip", "https://x/a", &dir, Some(&path)).unwrap();
    assert_eq!(PathBuf::from(&shell.program), file);
    for bad in ["a & calc", "%PATH%", "a\nb", "\"x", "a|b", "a > f"] {
        let err = skill_shell("claude", "vault-clip", bad, &dir, Some(&path)).unwrap_err();
        assert!(err.contains("batch file"), "{bad}: {err}");
    }
}

#[test]
fn unknown_preset_is_an_error() {
    let err = preset_shell(PRESETS, "nope", None).unwrap_err();
    assert!(err.contains("unknown"), "{err}");
}

#[test]
fn unknown_program_is_an_error() {
    let sessions = Sessions::default();
    let shell = Shell::new("/nonexistent/nixe-shell");
    assert!(sessions
        .open(&shell, &std::env::temp_dir(), 24, 80, |_, _| {})
        .is_err());
}
