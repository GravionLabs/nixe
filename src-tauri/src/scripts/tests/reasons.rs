//! The reasons why a script does not run (#1852).

use super::*;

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
