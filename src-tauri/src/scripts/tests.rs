use std::ffi::OsString;

use agent_scripts::harness::Harness;

use super::*;
use crate::test_dir::TestDir;

mod host;

/// A vault, the app data directory with the trust store, the runner state and the fake harness.
struct Fixture {
    root: TestDir,
}

impl Fixture {
    fn new() -> Self {
        let root = TestDir::new("nixe-scripts-");
        for sub in ["vault/.agents/scripts", "data", "state", "bin"] {
            fs::create_dir_all(root.join(sub)).unwrap();
        }
        Fixture { root }
    }

    fn vault(&self) -> PathBuf {
        self.root.join("vault")
    }

    fn data(&self) -> PathBuf {
        self.root.join("data")
    }

    /// A file of the fake harness: it appends a line for every call.
    #[cfg(unix)]
    fn calls(&self) -> PathBuf {
        self.root.join("calls")
    }

    #[cfg(unix)]
    fn started(&self) -> PathBuf {
        self.root.join("started")
    }

    /// A `PATH` with no agent CLI on it.
    fn path(&self) -> OsString {
        self.root.join("bin").into_os_string()
    }

    /// Writes `.agents/scripts/<name>.md` and returns its vault-relative path.
    fn script(&self, name: &str, front: &str, body: &str) -> String {
        let rel = format!(".agents/scripts/{name}.md");
        fs::write(
            self.vault().join(&rel),
            format!("---\nname: {name}\n{front}---\n{body}\n"),
        )
        .unwrap();
        rel
    }

    fn list(&self, host: &Host) -> Vec<ScriptInfo> {
        list(&self.vault(), &self.data(), host, Some(&self.path())).unwrap()
    }

    fn get(&self, host: &Host, file: &str) -> ScriptInfo {
        self.list(host)
            .into_iter()
            .find(|s| s.file == file)
            .unwrap_or_else(|| panic!("{file} is not listed"))
    }

    #[cfg(unix)]
    fn run(&self, host: &Host, file: &str, cancel: &AtomicBool) -> RunResult {
        run(
            &self.vault(),
            &self.data(),
            host,
            Some(&self.path()),
            file,
            RunArgs {
                file: Some("note.md".into()),
                ..RunArgs::default()
            },
            cancel,
        )
    }
}

/// A fake harness as a shell script: it records the call and runs `then`.
#[cfg(unix)]
fn fake_harness(fx: &Fixture, then: &str) -> String {
    use std::os::unix::fs::PermissionsExt;
    let path = fx.root.join("fake-harness.sh");
    fs::write(
        &path,
        format!(
            "#!/bin/sh\necho \"$@\" >> '{}'\n{then}\n",
            fx.calls().display()
        ),
    )
    .unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    path.to_string_lossy().into_owned()
}

/// A harness command that exists on every platform, for the tests that start nothing.
fn existing_program(fx: &Fixture) -> String {
    let path = fx
        .root
        .join("bin")
        .join(if cfg!(windows) { "agent.exe" } else { "agent" });
    fs::write(&path, "").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }
    "agent".into()
}

fn trust_current(fx: &Fixture, host: &Host, file: &str, grants: &[&str]) {
    let sha = fx.get(host, file).sha256;
    trust(
        &fx.vault(),
        &fx.data(),
        file,
        &sha,
        grants.iter().map(|g| (*g).to_owned()).collect(),
    )
    .unwrap();
}

#[test]
fn lists_valid_invalid_and_copilot_scripts_of_the_folder_only() {
    let fx = Fixture::new();
    let host = fx.host(&existing_program(&fx));
    let valid = fx.script(
        "summary",
        "description: Summarize\ntools: [Read]\ninputs:\n  tone:\n    default: short\n",
        "Summarize {file} ({tone}).",
    );
    let invalid = fx.script("broken", "timeout: banana\n", "Do it.");
    let copilot = fx.script("pilot", "harness: copilot\n", "Do it.");
    // Not scripts: a note elsewhere with the same frontmatter, a subfolder, another extension.
    fs::create_dir_all(fx.vault().join("notes")).unwrap();
    fs::write(
        fx.vault().join("notes/other.md"),
        "---\nname: other\n---\nDo it.\n",
    )
    .unwrap();
    fs::create_dir_all(fx.vault().join(".agents/scripts/sub")).unwrap();
    fs::write(
        fx.vault().join(".agents/scripts/sub/deep.md"),
        "---\nname: deep\n---\nDo it.\n",
    )
    .unwrap();
    fs::write(
        fx.vault().join(".agents/scripts/notes.txt"),
        "---\nname: notes\n---\nDo it.\n",
    )
    .unwrap();

    let listed = fx.list(&host);
    let files: Vec<&str> = listed.iter().map(|s| s.file.as_str()).collect();
    assert_eq!(files, [&invalid, &copilot, &valid]);

    let s = &listed[2];
    assert!(s.valid && s.runnable, "{s:?}");
    assert_eq!(s.name, "summary");
    assert_eq!(s.description.as_deref(), Some("Summarize"));
    assert_eq!(s.harness.as_deref(), Some("claude"));
    assert_eq!(s.output, Some("show"));
    assert_eq!(s.tools, ["Read"]);
    assert_eq!(s.inputs.len(), 1);
    assert_eq!(s.inputs[0].default.as_deref(), Some("short"));
    assert_eq!(s.trust, Trust::Untrusted);
    let bytes = fs::read(fx.vault().join(&valid)).unwrap();
    assert_eq!(s.sha256, sha256_hex(&bytes));

    let b = &listed[0];
    assert!(!b.valid && !b.runnable);
    let why = b.validation.as_ref().unwrap();
    assert_eq!(why.code, ReasonCode::Invalid);
    assert!(why.params["errors"].contains("timeout"), "{why}");
    assert_eq!(why.detail, format!("invalid: {}", why.params["errors"]));
    assert_eq!(b.reason.as_ref(), Some(why));
    // The same one by one, with the key each belongs to.
    assert!(
        b.issues.iter().any(|i| i.key == "timeout"),
        "{:?}",
        b.issues
    );
    assert!(listed[2].issues.is_empty());

    let c = &listed[1];
    assert!(c.valid && !c.runnable);
    assert_eq!(
        c.reason,
        Some(Reason::new(ReasonCode::HarnessCopilot, COPILOT_REASON))
    );
}

#[test]
fn a_vault_without_scripts_lists_none() {
    let fx = Fixture::new();
    fs::remove_dir(fx.vault().join(".agents/scripts")).unwrap();
    assert!(fx.list(&fx.host("agent")).is_empty());
}

#[cfg(unix)]
#[test]
fn a_link_out_of_the_folder_is_not_listed() {
    let fx = Fixture::new();
    let outside = fx.root.join("outside.md");
    fs::write(&outside, "---\nname: outside\n---\nDo it.\n").unwrap();
    std::os::unix::fs::symlink(&outside, fx.vault().join(".agents/scripts/outside.md")).unwrap();
    assert!(fx.list(&fx.host("agent")).is_empty());
    assert!(script_path(&fx.vault(), ".agents/scripts/outside.md").is_err());
}

#[test]
fn only_a_file_of_the_folder_is_a_script_path() {
    let fx = Fixture::new();
    let rel = fx.script("a", "", "Do it.");
    assert!(script_path(&fx.vault(), &rel).is_ok());
    fs::write(fx.vault().join("x.md"), "x").unwrap();
    for bad in [
        "x.md",
        ".agents/scripts/../../x.md",
        ".agents/scripts/sub/a.md",
        ".agents/scripts/",
        ".agents/scripts/missing.md",
        ".agents/scriptsa.md",
    ] {
        assert!(script_path(&fx.vault(), bad).is_err(), "{bad}");
    }
}

#[test]
fn a_missing_program_names_it() {
    let fx = Fixture::new();
    let host = fx.host("nixe-no-such-agent");
    let file = fx.script("a", "", "Do it.");
    let s = fx.get(&host, &file);
    assert!(!s.runnable);
    assert_eq!(
        s.reason,
        Some(
            Reason::new(
                ReasonCode::ProgramMissing,
                "nixe-no-such-agent was not found: install it and sign in"
            )
            .with("program", "nixe-no-such-agent")
        )
    );
}

#[test]
fn a_tool_that_needs_a_grant_is_runnable_only_with_it() {
    let fx = Fixture::new();
    let host = fx.host(&existing_program(&fx));
    let file = fx.script(
        "status",
        "tools: [Read, Edit, \"Bash(git status)\", \"Bash(git log)\", WebFetch]\n",
        "Status.",
    );
    let s = fx.get(&host, &file);
    assert!(!s.runnable);
    let why = s.reason.unwrap();
    assert_eq!(why.code, ReasonCode::ToolsNeedGrant);
    assert_eq!(why.params["tools"], "Bash, WebFetch");
    let why = why.detail;
    assert!(!why.contains("Read") && !why.contains("Edit"), "{why}");

    trust_current(
        &fx,
        &host,
        &file,
        &["Bash(git status)", "Bash(git log)", "WebFetch"],
    );
    let s = fx.get(&host, &file);
    assert_eq!(s.trust, Trust::Trusted);
    assert!(s.runnable, "{:?}", s.reason);
    assert_eq!(s.grants, ["Bash(git status)", "Bash(git log)", "WebFetch"]);

    // One entry of a tool without its grant still refuses.
    trust_current(&fx, &host, &file, &["Bash(git status)", "WebFetch"]);
    let s = fx.get(&host, &file);
    assert!(!s.runnable);
    assert!(s.reason.unwrap().detail.contains("Bash"));
}

#[test]
fn the_list_says_what_the_trust_dialog_and_a_start_need() {
    let fx = Fixture::new();
    let host = fx.host(&existing_program(&fx));
    let granted = fx.script(
        "granted",
        "tools: [Read, \"Bash(git status)\", \"Bash(git status)\", WebFetch]\n",
        "About {selection}",
    );
    let plain = fx.script(
        "plain",
        "output: { target: append, path: \"{file}\" }\n",
        "Write {{selection}} about {file}",
    );

    let info = fx.get(&host, &granted);
    assert_eq!(info.grant_tools, ["Bash(git status)", "WebFetch"]);
    assert!(info.uses_selection);
    // Only grants are missing: the script can be trusted.
    assert!(!info.runnable);
    assert_eq!(info.blocked, None);
    assert!(info
        .frontmatter
        .starts_with("name: granted\ntools: [Read, "));
    assert!(!info.frontmatter.contains("About"));

    let info = fx.get(&host, &plain);
    assert!(info.grant_tools.is_empty());
    assert!(!info.uses_selection, "doubled braces are literal text");

    // What no grant changes blocks the script.
    let host = fx.host("no-such-agent");
    let info = fx.get(&host, &granted);
    assert_eq!(info.blocked, info.reason);
    assert!(info.blocked.unwrap().detail.contains("no-such-agent"));
}

#[test]
fn trust_refuses_another_hash_and_a_grant_the_script_does_not_list() {
    let fx = Fixture::new();
    let host = fx.host(&existing_program(&fx));
    let file = fx.script("a", "tools: [Read, \"Bash(ls)\"]\n", "Do it.");
    let sha = fx.get(&host, &file).sha256;
    let other = "0".repeat(64);
    assert!(trust(&fx.vault(), &fx.data(), &file, &other, vec![]).is_err());
    for grant in ["Bash(rm -rf)", "Read"] {
        assert!(trust(&fx.vault(), &fx.data(), &file, &sha, vec![grant.into()]).is_err());
    }
    assert!(!fx.data().join(trust::TRUST_FILE).exists());
    assert_eq!(fx.get(&host, &file).trust, Trust::Untrusted);
}

#[test]
fn trust_is_stored_in_the_app_data_directory_and_a_changed_byte_makes_it_changed() {
    let fx = Fixture::new();
    let host = fx.host(&existing_program(&fx));
    let file = fx.script("a", "tools: [\"Bash(ls)\"]\n", "Do it.");
    trust_current(&fx, &host, &file, &["Bash(ls)"]);

    // A restart reads the store again from the app data directory; the vault holds nothing.
    let stored = trust::read(&fx.data()).unwrap();
    let key = vault_key(&fx.vault()).unwrap();
    let entry = stored.entry(&key, &file).unwrap();
    assert_eq!(entry.grants, ["Bash(ls)"]);
    assert!(!entry.trigger);
    assert!(!fx.vault().join(trust::TRUST_FILE).exists());
    assert!(!fx.vault().join(".nixe").exists());
    let s = fx.get(&host, &file);
    assert_eq!((s.trust, s.runnable), (Trust::Trusted, true));

    let path = fx.vault().join(&file);
    let mut bytes = fs::read(&path).unwrap();
    let last = bytes.len() - 2;
    bytes[last] = b'!';
    fs::write(&path, bytes).unwrap();
    let s = fx.get(&host, &file);
    assert_eq!(s.trust, Trust::Changed);
    assert!(s.grants.is_empty());
    assert!(!s.runnable);
}

#[test]
fn scripts_of_another_vault_have_their_own_trust() {
    let fx = Fixture::new();
    let host = fx.host(&existing_program(&fx));
    let file = fx.script("a", "", "Do it.");
    trust_current(&fx, &host, &file, &[]);
    let other = fx.root.join("other/.agents/scripts");
    fs::create_dir_all(&other).unwrap();
    fs::copy(fx.vault().join(&file), other.join("a.md")).unwrap();
    let listed = list(&fx.root.join("other"), &fx.data(), &host, Some(&fx.path())).unwrap();
    assert_eq!(listed[0].trust, Trust::Untrusted);
}

#[cfg(unix)]
#[test]
fn an_untrusted_or_changed_script_starts_nothing() {
    let fx = Fixture::new();
    let host = fx.host(&fake_harness(&fx, "printf 'the answer'"));
    let file = fx.script("a", "", "Do it.");
    let cancel = AtomicBool::new(false);

    let r = fx.run(&host, &file, &cancel);
    assert_eq!(r.status, "refused");
    assert_eq!(r.reason.unwrap().code, ReasonCode::FileNotTrusted);
    assert!(!fx.calls().exists());

    trust_current(&fx, &host, &file, &[]);
    fs::write(fx.vault().join(&file), "---\nname: a\n---\nDo it twice.\n").unwrap();
    let r = fx.run(&host, &file, &cancel);
    assert_eq!(r.status, "refused");
    assert_eq!(r.reason.unwrap().code, ReasonCode::FileChanged);
    assert!(!fx.calls().exists());
}

#[cfg(unix)]
#[test]
fn a_trusted_script_that_cannot_run_starts_nothing() {
    let fx = Fixture::new();
    let host = fx.host(&fake_harness(&fx, ""));
    let file = fx.script("a", "tools: [\"Bash(ls)\"]\n", "Do it.");
    trust_current(&fx, &host, &file, &[]);
    let r = fx.run(&host, &file, &AtomicBool::new(false));
    assert_eq!(r.status, "refused");
    assert_eq!(r.reason.unwrap().params["tools"], "Bash");
    assert!(!fx.calls().exists());
}

#[cfg(unix)]
#[test]
fn a_trusted_script_runs_with_the_fake_harness() {
    let fx = Fixture::new();
    let host = fx.host(&fake_harness(&fx, "printf 'the answer'"));
    let file = fx.script(
        "a",
        "tools: [Read, \"Bash(git status)\"]\n",
        "Summarize {file}.",
    );
    trust_current(&fx, &host, &file, &["Bash(git status)"]);
    let r = fx.run(&host, &file, &AtomicBool::new(false));
    assert_eq!(r.status, "ok", "{:?}", r.reason);
    assert_eq!(r.text, "the answer");
    assert_eq!(r.target, Some("show"));
    let call = fs::read_to_string(fx.calls()).unwrap();
    assert!(call.contains("--isolated"), "{call}");
    assert!(call.contains("--allow Bash(git status)"), "{call}");
    assert!(call.contains("Summarize note.md."), "{call}");
}

#[cfg(unix)]
#[test]
fn the_target_replace_comes_back_as_text() {
    let fx = Fixture::new();
    let host = fx.host(&fake_harness(&fx, "printf 'NEW'"));
    let file = fx.script("fix", "output:\n  target: replace\n", "Fix {selection}.");
    trust_current(&fx, &host, &file, &[]);
    let r = run(
        &fx.vault(),
        &fx.data(),
        &host,
        Some(&fx.path()),
        &file,
        RunArgs {
            file: Some("note.md".into()),
            selection: Some("old".into()),
            ..RunArgs::default()
        },
        &AtomicBool::new(false),
    );
    assert_eq!((r.status, r.text.as_str()), ("ok", "NEW"), "{:?}", r.reason);
    assert_eq!(r.target, Some("replace"));
}

#[cfg(unix)]
#[test]
fn stop_during_a_run_ends_it_as_cancelled() {
    let fx = Fixture::new();
    let host = fx.host(&fake_harness(
        &fx,
        &format!(
            "PATH=/usr/bin:/bin\ntouch '{}'\nsleep 30",
            fx.started().display()
        ),
    ));
    let file = fx.script("slow", "", "Wait.");
    trust_current(&fx, &host, &file, &[]);
    let scripts = Scripts::default();
    let key = vault_key(&fx.vault()).unwrap();
    let slot = scripts.start(&key, &file).unwrap();
    assert!(scripts.start(&key, &file).is_err(), "one run per script");

    use std::time::{Duration, Instant};
    let started = Instant::now();
    let result = std::thread::scope(|scope| {
        let running = scope.spawn(|| fx.run(&host, &file, slot.cancel()));
        while !fx.started().exists() {
            assert!(started.elapsed() < Duration::from_secs(20), "never started");
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(scripts.stop(&key, &file));
        running.join().unwrap()
    });
    assert_eq!(result.status, "cancelled");
    assert!(started.elapsed() < Duration::from_secs(20));

    drop(slot);
    assert!(!scripts.stop(&key, &file), "the run left the registry");
    assert!(scripts.start(&key, &file).is_ok());
}

#[test]
fn the_runner_accepts_the_mind_map_template() {
    let text = include_str!("../../tests/fixtures/mind-map-script.md");
    let script = format::parse(Path::new("mind-map.md"), text).expect("a valid script");

    assert!(script.warnings.is_empty(), "{:?}", script.warnings);
    assert_eq!(script.tools, ["Read", "Grep", "Glob", "Write"]);
    assert_eq!(script.inputs.keys().collect::<Vec<_>>(), ["topic"]);
    assert!(script.inputs["topic"].required);
    assert_eq!(script.output.target, Target::Show);
    // Trusting the script is enough: no tool needs a grant.
    assert!(grant_tools(&script.tools).is_empty());
}

#[test]
fn a_reason_serializes_with_its_code_parameters_text_and_cause() {
    let cause = Reason::new(ReasonCode::FileGone, "a.md is gone").with("file", "a.md");
    let failed =
        Reason::new(ReasonCode::RunFailed, "the run failed: a.md is gone").caused_by(cause.clone());
    assert_eq!(
        serde_json::to_value(&failed).unwrap(),
        serde_json::json!({
            "code": "run-failed",
            "params": {},
            "detail": "the run failed: a.md is gone",
            "cause": { "code": "file-gone", "params": { "file": "a.md" }, "detail": "a.md is gone" },
        })
    );
    assert!(serde_json::to_value(&cause).unwrap().get("cause").is_none());
}

#[test]
fn a_busy_script_and_a_held_vault_have_their_own_codes() {
    let runs = Runs::default();
    let _slot = runs.start("v", "s").unwrap();
    let busy = runs.start("v", "s").err().unwrap();
    assert_eq!(busy.code, ReasonCode::AlreadyRunning);
    assert_eq!(runner_reason(busy.detail).code, ReasonCode::AlreadyRunning);
    assert_eq!(runner_reason("boom".into()).code, ReasonCode::Other);
    let held = CommandError::coded(crate::command_error::ErrorCode::VaultBusy, "vault-busy: x");
    assert_eq!(Reason::from(held).code, ReasonCode::VaultBusy);
    assert_eq!(
        Reason::from(CommandError::plain("x")).code,
        ReasonCode::Other
    );
}
