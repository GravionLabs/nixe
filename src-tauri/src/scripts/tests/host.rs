//! The runner host of the fixture, and the `PATH` a run looks its harness up in (#1649).

use super::*;

impl Fixture {
    /// The runner host with the harness `claude` replaced by `command`, no user config and the
    /// state directory of the fixture.
    pub(super) fn host(&self, command: &str) -> Host {
        Host {
            harnesses: vec![Harness {
                id: "claude".into(),
                command: vec![command.into()],
                model_args: vec!["--model".into(), "{model}".into()],
                print_args: vec!["-p".into(), "{prompt}".into()],
                tools_args: vec!["--tools".into(), "{tools}".into()],
                allow_tool_args: vec!["--allow".into(), "{tool}".into()],
                isolate_args: vec!["--isolated".into()],
                max_turns_args: Vec::new(),
                triggered: None,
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
}

#[cfg(unix)]
#[test]
fn a_harness_only_on_the_given_path_runs_and_gets_that_path() {
    let fx = Fixture::new();
    // a bare name that the `PATH` of the test process does not have, as from the Dock
    let name = "nixe-agent-of-the-login-path";
    fs::rename(
        fake_harness(&fx, "printf '%s' \"$PATH\""),
        fx.root.join("bin").join(name),
    )
    .unwrap();
    let host = fx.host(name);
    let file = fx.script("a", "", "Do it.");
    trust_current(&fx, &host, &file, &[]);
    assert!(fx.get(&host, &file).runnable);

    let r = fx.run(&host, &file, &AtomicBool::new(false));
    assert_eq!(r.status, "ok", "{:?}", r.reason);
    assert_eq!(OsString::from(r.text), fx.path());
}
