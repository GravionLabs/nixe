//! The runner host of the fixture, and the `PATH` a triggered run looks its harness up in (#1649).

use agent_scripts::harness::{Harness, Triggered};

use super::*;

impl Fx {
    pub(super) fn host(&self) -> Host {
        Host {
            harnesses: vec![Harness {
                id: "claude".into(),
                command: vec![self.harness_path().to_string_lossy().into_owned()],
                model_args: vec!["--model".into(), "{model}".into()],
                print_args: vec!["-p".into(), "{prompt}".into()],
                tools_args: vec!["--tools".into(), "{tools}".into()],
                allow_tool_args: vec!["--allow".into(), "{tool}".into()],
                isolate_args: vec!["--isolated".into()],
                max_turns_args: Vec::new(),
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
}

#[test]
fn a_triggered_run_finds_a_harness_that_is_only_on_the_path_of_the_context() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    fs::write(fx.vault().join("inbox/a.md"), "# A\n").unwrap();
    let sha = fx.info(SCRIPT).sha256;
    let mut ctx = fx.ctx();
    // the bare name, which the `PATH` of the test process does not have
    ctx.host.harnesses[0].command = vec!["fake-claude".into()];

    let ended = run_triggered(
        &ctx,
        SCRIPT,
        "inbox",
        &sha,
        "inbox/a.md",
        DEFAULT_PREFIX,
        T0,
        &AtomicBool::new(false),
    );

    assert_eq!(ended.status, "ok", "{ended:?}");
    assert_eq!(fx.calls().len(), 1);
}
