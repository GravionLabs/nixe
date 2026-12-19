//! The folder trigger engine with temp Git vaults, a fake harness (a shell script) and an injected
//! clock.

use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Instant;

use agent_scripts::harness::{Harness, Triggered};

use super::*;
use crate::scripts::{list_with, trust, trust_with, ScriptInfo};
use crate::test_dir::TestDir;

mod vault_lock;

/// The start of the injected clock: 2027-01-15, ms since the epoch.
const T0: i64 = 1_800_000_000_000;
/// The argument the fake host adds to a triggered call only.
const TRIGGERED_MARK: &str = "--triggered-mark";
/// The answer of the fake harness in the JSON of claude.
const ANSWER: &str = r#"printf '{"result":"done","is_error":false,"permission_denials":[]}'"#;
const SCRIPT: &str = ".agents/scripts/inbox.md";

struct Fx {
    root: TestDir,
    now: Arc<AtomicI64>,
    events: Arc<Mutex<Vec<TriggerEvent>>>,
}

impl Fx {
    /// A Git vault with one commit, the script `inbox` that watches `inbox/`, and a harness that
    /// writes `inbox/summary.md`.
    fn new() -> Fx {
        let fx = Fx::bare();
        let repo = Repository::init(fx.vault()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "Test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
        fx.commit_all("initial");
        fx
    }

    /// The same without Git.
    fn bare() -> Fx {
        let root = TestDir::new("nixe-trigger-");
        for sub in [
            "vault/.agents/scripts",
            "vault/inbox",
            "data",
            "config",
            "state",
            "bin",
        ] {
            fs::create_dir_all(root.join(sub)).unwrap();
        }
        let fx = Fx {
            root,
            now: Arc::new(AtomicI64::new(T0)),
            events: Arc::new(Mutex::new(Vec::new())),
        };
        fs::write(fx.vault().join("README.md"), "# Vault\n").unwrap();
        fx.script(
            "inbox",
            "tools: [Read, Edit, Write]\ntriggers:\n  - watch: inbox\n",
        );
        fx.behave(&format!("printf 'summary\\n' > inbox/summary.md\n{ANSWER}"));
        fx.harness();
        fx
    }

    fn vault(&self) -> PathBuf {
        self.root.join("vault")
    }

    fn data(&self) -> PathBuf {
        self.root.join("data")
    }

    fn calls(&self) -> Vec<String> {
        fs::read_to_string(self.root.join("calls"))
            .map(|t| {
                t.split("\n--call--\n")
                    .filter(|c| !c.is_empty())
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Writes `.agents/scripts/<name>.md` with the frontmatter lines `front`.
    fn script(&self, name: &str, front: &str) -> String {
        let rel = format!(".agents/scripts/{name}.md");
        fs::write(
            self.vault().join(&rel),
            format!("---\nname: {name}\n{front}---\nSummarize {{file}}.\n"),
        )
        .unwrap();
        rel
    }

    /// What the fake harness does after it recorded its call (shell, in the worktree).
    fn behave(&self, script: &str) {
        fs::write(self.root.join("behavior"), script).unwrap();
    }

    fn harness(&self) {
        use std::os::unix::fs::PermissionsExt;
        let path = self.harness_path();
        fs::write(
            &path,
            format!(
                "#!/bin/sh\n{{ printf '%s\\n' \"$@\"; pwd; printf -- '--call--\\n'; }} >> '{calls}'\n. '{behavior}'\n",
                calls = self.root.join("calls").display(),
                behavior = self.root.join("behavior").display(),
            ),
        )
        .unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn harness_path(&self) -> PathBuf {
        self.root.join("bin").join("fake-claude")
    }

    fn host(&self) -> Host {
        Host {
            harnesses: vec![Harness {
                id: "claude".into(),
                command: vec![self.harness_path().to_string_lossy().into_owned()],
                model_args: vec!["--model".into(), "{model}".into()],
                print_args: vec!["-p".into(), "{prompt}".into()],
                tools_args: vec!["--tools".into(), "{tools}".into()],
                allow_tool_args: vec!["--allow".into(), "{tool}".into()],
                isolate_args: vec!["--isolated".into()],
                triggered: Some(Triggered {
                    read_tools: vec!["Read".into(), "Grep".into(), "Glob".into()],
                    write_tools: vec!["Edit".into(), "Write".into()],
                    args: vec![TRIGGERED_MARK.into()],
                    settings_args: vec!["--settings".into(), "{settings}".into()],
                }),
            }],
            config_file: None,
            user_scripts: None,
            state_dir: Some(self.root.join("state")),
            replace: true,
            events: false,
            events_dir: None,
            events_run: None,
        }
    }

    fn ctx(&self) -> Context {
        let now = self.now.clone();
        let events = self.events.clone();
        Context {
            vault: self.vault(),
            data_dir: self.data(),
            config_dir: self.root.join("config"),
            host: self.host(),
            path: Some(self.root.join("bin").into_os_string()),
            runs: Runs::default(),
            clock: Arc::new(move || now.load(Ordering::SeqCst)),
            emit: Arc::new(move |e| events.lock().unwrap().push(e.clone())),
        }
    }

    fn settings(&self, json: &str) {
        fs::write(self.root.join("config").join("settings.json"), json).unwrap();
    }

    fn list(&self) -> Vec<ScriptInfo> {
        let config = Config::read(&self.root.join("config"));
        let path = self.root.join("bin").into_os_string();
        list_with(
            &self.vault(),
            &self.data(),
            &self.host(),
            Some(&path),
            &config,
        )
        .unwrap()
    }

    fn info(&self, file: &str) -> ScriptInfo {
        self.list().into_iter().find(|s| s.file == file).unwrap()
    }

    /// Trusts the script with the trigger statement.
    fn trust_trigger(&self, file: &str) {
        let sha = self.info(file).sha256;
        trust_with(&self.vault(), &self.data(), file, &sha, vec![], true).unwrap();
    }

    fn engine(&self) -> Arc<Engine> {
        Engine::open(self.ctx()).unwrap()
    }

    fn commit_all(&self, message: &str) {
        let repo = Repository::open(self.vault()).unwrap();
        let mut index = repo.index().unwrap();
        index
            .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
            .unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = repo.signature().unwrap();
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &parents)
            .unwrap();
    }

    /// Writes a vault file and tells the engine.
    fn arrive(&self, engine: &Engine, rel: &str, content: &str) {
        let path = self.vault().join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        engine.notice(&[path]);
    }

    fn advance(&self, ms: i64) {
        self.now.fetch_add(ms, Ordering::SeqCst);
    }

    /// Lets the debounce pass and ticks until nothing waits or runs.
    fn settle(&self, engine: &Arc<Engine>) {
        self.advance(DEBOUNCE_MS);
        let until = Instant::now() + Duration::from_secs(30);
        loop {
            engine.tick();
            if engine.idle() {
                return;
            }
            assert!(Instant::now() < until, "the engine did not settle");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn wait_for(&self, what: &str, done: impl Fn() -> bool) {
        let until = Instant::now() + Duration::from_secs(30);
        while !done() {
            assert!(Instant::now() < until, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn events(&self) -> Vec<TriggerEvent> {
        self.events.lock().unwrap().clone()
    }

    fn states(&self, file: &str) -> Vec<FileState> {
        self.events()
            .into_iter()
            .filter(|e| e.file == file)
            .map(|e| e.state)
            .collect()
    }

    fn branches(&self) -> Vec<String> {
        let repo = Repository::open(self.vault()).unwrap();
        let mut out: Vec<String> = repo
            .branches(Some(BranchType::Local))
            .unwrap()
            .map(|b| b.unwrap().0.name().unwrap().unwrap().to_owned())
            .filter(|n| n.starts_with(DEFAULT_PREFIX))
            .collect();
        out.sort();
        out
    }

    fn head(&self) -> (String, String) {
        let repo = Repository::open(self.vault()).unwrap();
        let head = repo.head().unwrap();
        (
            head.shorthand().unwrap().to_owned(),
            head.target().unwrap().to_string(),
        )
    }

    /// The status of the vault, path and flags.
    fn status(&self) -> Vec<(String, u32)> {
        let repo = Repository::open(self.vault()).unwrap();
        let mut opts = StatusOptions::new();
        opts.include_untracked(true).recurse_untracked_dirs(true);
        let statuses = repo.statuses(Some(&mut opts)).unwrap();
        statuses
            .iter()
            .map(|e| (e.path().unwrap().to_owned(), e.status().bits()))
            .collect()
    }

    fn store(&self) -> HandledStore {
        read_handled(&self.data()).unwrap()
    }

    fn key(&self) -> String {
        vault_key(&self.vault()).unwrap()
    }
}

fn reason_of(fx: &Fx, file: &str) -> Option<String> {
    fx.info(file).trigger_reason
}

#[test]
fn a_new_file_starts_one_triggered_run_on_a_review_branch_after_the_debounce() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    let head = fx.head();
    fx.arrive(&engine, "inbox/a.md", "# A\n");
    let status = fx.status();
    let index = fs::read(fx.vault().join(".git/index")).unwrap();

    fx.advance(DEBOUNCE_MS - 1);
    engine.tick();
    assert!(fx.events().is_empty(), "not before the debounce");
    fx.settle(&engine);

    let calls = fx.calls();
    assert_eq!(calls.len(), 1, "one run");
    let argv: Vec<&str> = calls[0].lines().collect();
    assert!(
        argv.contains(&TRIGGERED_MARK),
        "the triggered call: {argv:?}"
    );
    let cwd = argv[argv.len() - 1];
    assert!(
        cwd.starts_with(&*fx.data().join(RUNS_DIR).to_string_lossy()),
        "{cwd}"
    );
    assert_eq!(
        fx.states("inbox/a.md"),
        [FileState::Queued, FileState::Running, FileState::Done]
    );

    let branches = fx.branches();
    assert_eq!(branches.len(), 1);
    let branch = &branches[0];
    assert!(branch.starts_with("claude/script-inbox-"), "{branch}");
    let done = fx.events().pop().unwrap();
    assert_eq!(done.branch.as_deref(), Some(branch.as_str()));

    let repo = Repository::open(fx.vault()).unwrap();
    let tip = repo
        .find_branch(branch, BranchType::Local)
        .unwrap()
        .get()
        .peel_to_commit()
        .unwrap();
    let input = tip.parent(0).unwrap();
    assert_eq!(input.parent_id(0).unwrap().to_string(), head.1, "from HEAD");
    assert!(input
        .message()
        .unwrap()
        .contains("\nNixe-Script-Input: inbox/a.md\n"));
    let input_diff = repo
        .diff_tree_to_tree(
            Some(&input.parent(0).unwrap().tree().unwrap()),
            Some(&input.tree().unwrap()),
            None,
        )
        .unwrap();
    let input_files: Vec<_> = input_diff
        .deltas()
        .map(|d| d.new_file().path().unwrap().to_owned())
        .collect();
    assert_eq!(input_files, [PathBuf::from("inbox/a.md")], "the file alone");
    let change_diff = repo
        .diff_tree_to_tree(
            Some(&input.tree().unwrap()),
            Some(&tip.tree().unwrap()),
            None,
        )
        .unwrap();
    let changed: Vec<_> = change_diff
        .deltas()
        .map(|d| d.new_file().path().unwrap().to_owned())
        .collect();
    assert_eq!(changed, [PathBuf::from("inbox/summary.md")]);

    // the review compares against the input commit
    let base =
        crate::git::review_base(&repo, repo.head().unwrap().target().unwrap(), tip.id()).unwrap();
    assert_eq!(base, input.id());

    assert_eq!(fx.head(), head, "HEAD and the branch are unchanged");
    assert_eq!(fx.status(), status, "the working tree is unchanged");
    assert_eq!(
        fs::read(fx.vault().join(".git/index")).unwrap(),
        index,
        "the index too"
    );
    assert!(!fx.vault().join("inbox/summary.md").exists());
    assert!(
        repo.worktrees().unwrap().is_empty(),
        "the worktree is removed"
    );
    assert_eq!(fs::read_dir(fx.data().join(RUNS_DIR)).unwrap().count(), 0);
    assert!(fx
        .store()
        .handled(&fx.key(), SCRIPT, "inbox/a.md", &sha256_hex(b"# A\n")));
}

#[test]
fn the_same_file_does_not_run_again_but_a_renamed_one_and_new_content_do() {
    let fx = Fx::new();
    fx.behave(&format!("printf 'x\\n' > out.md\n{ANSWER}"));
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "one\n");
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1);

    // touched with the same content
    fx.arrive(&engine, "inbox/a.md", "one\n");
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1, "same path, same hash");

    fs::rename(fx.vault().join("inbox/a.md"), fx.vault().join("inbox/b.md")).unwrap();
    engine.notice(&[fx.vault().join("inbox/a.md"), fx.vault().join("inbox/b.md")]);
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 2, "a renamed file is new");

    fx.arrive(&engine, "inbox/b.md", "two\n");
    fx.settle(&engine);
    assert_eq!(
        fx.calls().len(),
        3,
        "the same path with other content is new"
    );
    assert_eq!(fx.branches().len(), 3);
}

#[test]
fn a_file_changing_while_the_script_runs_is_offered_not_run() {
    let fx = Fx::new();
    let hold = fx.root.join("hold");
    let started = fx.root.join("started");
    fs::write(&hold, "").unwrap();
    fx.behave(&format!(
        "touch '{started}'\nwhile [ -e '{hold}' ]; do sleep 0.02; done\nprintf 'x\\n' > out.md\n{ANSWER}",
        started = started.display(),
        hold = hold.display(),
    ));
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.advance(DEBOUNCE_MS);
    engine.tick();
    fx.wait_for("the run", || started.exists());

    fx.arrive(&engine, "inbox/c.md", "c\n");
    fx.advance(DEBOUNCE_MS);
    engine.tick();
    assert!(
        fx.states("inbox/c.md").is_empty(),
        "not queued while it runs"
    );
    fs::remove_file(&hold).unwrap();
    fx.settle(&engine);

    assert_eq!(fx.calls().len(), 1, "only a.md ran");
    assert_eq!(fx.states("inbox/c.md"), [FileState::Offered]);
    let offered = engine.offered();
    assert_eq!(offered.len(), 1);
    assert_eq!(offered[0].file, "inbox/c.md");
    assert!(offered[0].reason.contains("changed while the script ran"));

    // the user chooses it
    engine.run_offered(SCRIPT, "inbox/c.md").unwrap();
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 2);
    assert!(engine.offered().is_empty());
}

#[test]
fn a_manual_run_of_the_script_also_makes_an_arriving_file_offered() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    let ctx = fx.ctx();
    let runs = ctx.runs.clone();
    let engine = Engine::open(ctx).unwrap();
    let manual = runs.start(&fx.key(), SCRIPT).unwrap();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.advance(DEBOUNCE_MS);
    engine.tick();
    assert!(fx.states("inbox/a.md").is_empty());
    drop(manual);
    fx.settle(&engine);
    assert!(fx.calls().is_empty());
    assert_eq!(fx.states("inbox/a.md"), [FileState::Offered]);
}

#[test]
fn a_file_the_run_wrote_does_not_trigger_when_its_review_is_accepted_or_synced() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1);
    let branch = fx.branches().pop().unwrap();
    assert!(
        !fx.vault().join("inbox/summary.md").exists(),
        "the run wrote into its worktree, not into the vault"
    );

    // the review is accepted: the note reaches the vault with a commit that names the branch
    fs::write(fx.vault().join("inbox/summary.md"), "summary\n").unwrap();
    fx.commit_all(&format!(
        "review: accept changes from {branch}\n\nAccepted 1 of 1 changed notes."
    ));
    engine.notice(&[fx.vault().join("inbox/summary.md")]);
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1, "the accepted note does not trigger");
    assert!(fx.states("inbox/summary.md").is_empty());
    assert!(fx.store().handled(
        &fx.key(),
        SCRIPT,
        "inbox/summary.md",
        &sha256_hex(b"summary\n")
    ));

    // a review of another script, `inbox-x`, is no review of `inbox`
    fs::write(fx.vault().join("inbox/other.md"), "other\n").unwrap();
    fx.commit_all("review: accept changes from claude/script-inbox-x-20270101-000000");
    engine.notice(&[fx.vault().join("inbox/other.md")]);
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 2);
}

#[test]
fn two_files_queue_and_run_one_after_the_other() {
    let fx = Fx::new();
    let log = fx.root.join("order");
    fx.behave(&format!(
        "echo start >> '{log}'\nsleep 0.2\necho end >> '{log}'\nprintf 'x\\n' > out.md\n{ANSWER}",
        log = log.display()
    ));
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.arrive(&engine, "inbox/b.md", "b\n");
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 2);
    assert_eq!(
        fs::read_to_string(&log).unwrap(),
        "start\nend\nstart\nend\n",
        "never two at once"
    );
    let order: Vec<(String, FileState)> = fx
        .events()
        .into_iter()
        .filter(|e| e.state != FileState::Queued)
        .map(|e| (e.file, e.state))
        .collect();
    assert_eq!(
        order,
        [
            ("inbox/a.md".into(), FileState::Running),
            ("inbox/a.md".into(), FileState::Done),
            ("inbox/b.md".into(), FileState::Running),
            ("inbox/b.md".into(), FileState::Done),
        ]
    );
    assert_eq!(fx.branches().len(), 2);
    assert_eq!(
        fx.store()
            .starts(&fx.key(), SCRIPT, fx.now.load(Ordering::SeqCst)),
        2
    );
}

#[test]
fn the_25th_start_in_24_hours_is_offered_instead() {
    let fx = Fx::new();
    fx.behave(ANSWER);
    fx.trust_trigger(SCRIPT);
    let key = fx.key();
    // 23 starts in the last 24 hours, one older
    update_handled(&fx.data(), |s| {
        let record = s.record_mut(&key, SCRIPT);
        record.starts.push(T0 - DAY_MS - 1);
        record.starts.extend((0..23).map(|i| T0 - 1_000 * (i + 1)));
    })
    .unwrap();
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/24.md", "24\n");
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1, "the 24th starts");

    fx.arrive(&engine, "inbox/25.md", "25\n");
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1, "the 25th does not");
    assert_eq!(
        fx.states("inbox/25.md"),
        [FileState::Queued, FileState::Offered]
    );
    let offered = engine.offered();
    assert!(offered[0].reason.contains("limit of 24"), "{offered:?}");
}

#[test]
fn the_daily_limit_comes_from_the_settings_clamped() {
    assert_eq!(Config::from_settings(None), Config::default());
    let config = Config::from_settings(Some(
        r#"{"scriptTriggerRunsPerDay": 500, "scriptTriggersEnabled": false, "reviewBranchPrefix": "ai/"}"#,
    ));
    assert_eq!(
        config,
        Config {
            enabled: false,
            runs_per_day: 96,
            prefix: "ai/".into()
        }
    );
    assert_eq!(
        Config::from_settings(Some(r#"{"scriptTriggerRunsPerDay": 0}"#)).runs_per_day,
        1
    );
    assert_eq!(Config::from_settings(Some("{ damaged")), Config::default());

    let fx = Fx::new();
    fx.behave(ANSWER);
    fx.settings(r#"{"scriptTriggerRunsPerDay": 1}"#);
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.arrive(&engine, "inbox/b.md", "b\n");
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1);
    assert_eq!(engine.offered().len(), 1);
}

#[test]
fn a_failed_run_and_a_run_that_changed_no_note_leave_no_branch() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();

    fx.behave("exit 3");
    fx.arrive(&engine, "inbox/fail.md", "f\n");
    fx.settle(&engine);
    assert!(fx.branches().is_empty(), "no branch after a failure");
    assert_eq!(
        fx.states("inbox/fail.md"),
        [
            FileState::Queued,
            FileState::Running,
            FileState::Failed,
            FileState::Offered
        ]
    );
    assert!(!fx
        .store()
        .handled(&fx.key(), SCRIPT, "inbox/fail.md", &sha256_hex(b"f\n")));
    let offered = engine.offered();
    assert_eq!(offered.len(), 1);
    assert!(
        offered[0].reason.starts_with("the run failed"),
        "{offered:?}"
    );

    // only a file that is no note, and the answer: nothing for a review
    fx.behave(&format!("printf 'x' > data.bin\n{ANSWER}"));
    fx.arrive(&engine, "inbox/quiet.md", "q\n");
    fx.settle(&engine);
    assert!(fx.branches().is_empty(), "no branch without a changed note");
    let done = fx.events().pop().unwrap();
    assert_eq!(done.state, FileState::Done);
    assert_eq!(done.branch, None);
    assert!(
        done.reason.unwrap().contains("data.bin"),
        "dropped files are named"
    );
    // it ended ok: handled, with or without a change (ADR 0011)
    assert!(fx
        .store()
        .handled(&fx.key(), SCRIPT, "inbox/quiet.md", &sha256_hex(b"q\n")));

    // a run the harness answers without the JSON result is an error, never a manual run
    fx.behave("echo plain text");
    fx.arrive(&engine, "inbox/plain.md", "p\n");
    fx.settle(&engine);
    assert!(fx.branches().is_empty());
    assert_eq!(fx.states("inbox/plain.md")[2], FileState::Failed);
    let repo = Repository::open(fx.vault()).unwrap();
    assert!(repo.worktrees().unwrap().is_empty());
}

#[test]
fn scripts_that_cannot_trigger_say_why_and_never_run() {
    let fx = Fx::new();
    let untrusted = fx.script("untrusted", "tools: [Edit]\ntriggers:\n  - watch: inbox\n");
    let plain_trust = fx.script("plain", "tools: [Edit]\ntriggers:\n  - watch: inbox\n");
    let replace = fx.script(
        "replace",
        "tools: [Edit]\noutput:\n  target: replace\ntriggers:\n  - watch: inbox\n",
    );
    let show = fx.script("show", "tools: [Read]\ntriggers:\n  - watch: inbox\n");
    let input = fx.script(
        "input",
        "tools: [Edit]\ninputs:\n  tone:\n    required: true\ntriggers:\n  - watch: inbox\n",
    );
    fs::remove_file(fx.vault().join(SCRIPT)).unwrap();
    let sha = fx.info(&plain_trust).sha256;
    trust(&fx.vault(), &fx.data(), &plain_trust, &sha, vec![]).unwrap();
    for file in [&replace, &show, &input] {
        fx.trust_trigger(file);
    }

    assert!(reason_of(&fx, &untrusted).unwrap().contains("not trusted"));
    assert!(reason_of(&fx, &plain_trust)
        .unwrap()
        .contains("trusted without the trigger"));
    assert!(!fx.info(&plain_trust).trigger_trusted);
    assert!(reason_of(&fx, &replace).unwrap().contains("replace"));
    assert!(reason_of(&fx, &show)
        .unwrap()
        .contains("show without Edit or Write"));
    assert!(reason_of(&fx, &input).unwrap().contains("tone"));
    for s in fx.list() {
        assert!(!s.trigger_active, "{}", s.file);
        assert_eq!(s.watch, ["inbox"]);
    }

    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.settle(&engine);
    assert!(fx.calls().is_empty());
    assert!(fx.events().is_empty());
}

#[test]
fn a_vault_without_git_or_an_empty_prefix_never_triggers() {
    let fx = Fx::bare();
    fx.trust_trigger(SCRIPT);
    assert!(reason_of(&fx, SCRIPT)
        .unwrap()
        .contains("no Git repository"));
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.settle(&engine);
    assert!(fx.calls().is_empty());

    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    fx.settings(r#"{"reviewBranchPrefix": ""}"#);
    assert!(reason_of(&fx, SCRIPT).unwrap().contains("prefix is empty"));
    let engine = fx.engine();
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.settle(&engine);
    assert!(fx.calls().is_empty());
}

#[test]
fn a_changed_script_does_not_trigger_until_trusted_again() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    assert!(fx.info(SCRIPT).trigger_active);
    fx.script(
        "inbox",
        "tools: [Read, Edit, Write]\ntriggers:\n  - watch: inbox\n  - schedule: \"0 8 * * *\"\n",
    );
    let info = fx.info(SCRIPT);
    assert!(info.trigger_reason.unwrap().contains("changed since"));
    assert_eq!(info.ignored_triggers.len(), 1);
    assert!(info.ignored_triggers[0].contains("poimen"));
}

#[test]
fn new_files_present_at_vault_open_are_offered_and_do_not_run() {
    let fx = Fx::new();
    fs::write(fx.vault().join("inbox/old.md"), "old\n").unwrap();
    fx.trust_trigger(SCRIPT);
    // while Nixe was closed
    fs::create_dir_all(fx.vault().join("inbox/sub")).unwrap();
    fs::write(fx.vault().join("inbox/sub/new.md"), "new\n").unwrap();
    fs::write(fx.vault().join("inbox/.hidden.md"), "h\n").unwrap();

    let engine = fx.engine();
    fx.settle(&engine);
    assert!(fx.calls().is_empty(), "nothing runs by itself");
    let offered: Vec<String> = engine.offered().into_iter().map(|o| o.file).collect();
    assert_eq!(
        offered,
        ["inbox/sub/new.md"],
        "the file trusted before is handled"
    );

    engine.run_offered(SCRIPT, "inbox/sub/new.md").unwrap();
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1);
    assert!(
        engine.run_offered(SCRIPT, "inbox/old.md").is_err(),
        "not offered"
    );
}

#[test]
fn switched_off_nothing_runs_and_switched_on_the_files_are_offered() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    fx.settings(r#"{"scriptTriggersEnabled": false}"#);
    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.settle(&engine);
    assert!(fx.calls().is_empty());
    assert!(reason_of(&fx, SCRIPT).unwrap().contains("switched off"));

    fx.settings(r#"{"scriptTriggersEnabled": true}"#);
    fx.settle(&engine);
    assert!(fx.calls().is_empty(), "offered, not run");
    assert_eq!(fx.states("inbox/a.md"), [FileState::Offered]);
}

#[test]
fn a_start_refused_because_the_script_runs_elsewhere_keeps_the_file_waiting() {
    use std::os::unix::fs::MetadataExt;
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    let engine = fx.engine();
    // the run lock of the runner, as another process (poimen, the CLI) holds it
    let meta = fs::metadata(fx.vault().join(SCRIPT)).unwrap();
    let locks = fx.root.join("state").join("locks");
    fs::create_dir_all(&locks).unwrap();
    let lock =
        fs::File::create(locks.join(format!("{:x}-{:x}.lock", meta.dev(), meta.ino()))).unwrap();
    lock.lock().unwrap();

    fx.arrive(&engine, "inbox/a.md", "a\n");
    fx.advance(DEBOUNCE_MS);
    for _ in 0..10 {
        engine.tick();
        std::thread::sleep(Duration::from_millis(30));
    }
    assert!(fx.calls().is_empty());
    assert!(!engine.idle(), "the file still waits");
    assert_eq!(
        fx.store()
            .starts(&fx.key(), SCRIPT, fx.now.load(Ordering::SeqCst)),
        0,
        "not counted"
    );
    assert!(!fx.states("inbox/a.md").contains(&FileState::Offered));

    drop(lock);
    fx.settle(&engine);
    assert_eq!(fx.calls().len(), 1);
    assert_eq!(fx.states("inbox/a.md").last(), Some(&FileState::Done));
}

#[test]
fn stale_worktrees_of_an_ended_session_are_removed_with_their_input_only_branches() {
    let fx = Fx::new();
    let repo = Repository::open(fx.vault()).unwrap();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    repo.branch("claude/script-inbox-20270101-000000", &head, false)
        .unwrap();
    let reference = repo
        .find_reference("refs/heads/claude/script-inbox-20270101-000000")
        .unwrap();
    let dir = fx
        .data()
        .join(RUNS_DIR)
        .join("nixe-script-inbox-20270101-000000");
    fs::create_dir_all(dir.parent().unwrap()).unwrap();
    let mut opts = WorktreeAddOptions::new();
    opts.reference(Some(&reference));
    repo.worktree("nixe-script-inbox-20270101-000000", &dir, Some(&opts))
        .unwrap();
    let wt = Repository::open(&dir).unwrap();
    fs::write(dir.join("in.md"), "in\n").unwrap();
    commit_paths(
        &wt,
        &["in.md".into()],
        "script input: in.md\n\nNixe-Script-Input: in.md\n",
    )
    .unwrap();

    // A held lock of the vault: the open does not wait for it and leaves them for the next one.
    let holder = crate::git::lock::probe::hold(&fx.vault());
    let started = Instant::now();
    drop(fx.engine());
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(dir.exists());
    assert_eq!(fx.branches().len(), 1);
    drop(holder);

    let _engine = fx.engine();
    assert!(!dir.exists());
    assert!(repo.worktrees().unwrap().is_empty());
    assert!(fx.branches().is_empty());
}

#[test]
fn watch_entries_are_folders_with_subfolders_or_globs_inside_the_vault() {
    let set = matcher(&["inbox".into()]).unwrap();
    assert!(set.is_match("inbox/a.md"));
    assert!(set.is_match("inbox/sub/b.pdf"));
    assert!(!set.is_match("inboxes/a.md"));
    assert!(!set.is_match("notes/inbox/a.md"));

    let set = matcher(&["./clips/*.md".into()]).unwrap();
    assert!(set.is_match("clips/a.md"));
    assert!(!set.is_match("clips/a.pdf"));

    for bad in ["", ".", "/abs", "../out", "a/../../b", "c:/x"] {
        assert!(matcher(&[bad.into()]).is_err(), "{bad}");
    }

    let parsed = watch_entries(&serde_json::json!([
        { "watch": "inbox" },
        { "schedule": "0 8 * * *" },
        { "other": 1 },
        { "watch": 3 }
    ]));
    assert_eq!(parsed.watch, ["inbox"]);
    assert_eq!(parsed.ignored.len(), 3);

    assert!(candidate("inbox/a.md"));
    assert!(!candidate("inbox/.a.md"));
    assert!(!candidate(".git/config"));
    assert!(!candidate("inbox/a.md.nixe-tmp"));
}
