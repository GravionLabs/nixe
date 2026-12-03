//! The Windows installer of a pre-release version must not be an MSI.
//!
//! WiX accepts only a numeric pre-release identifier up to 65535 for an MSI, but GitVersion
//! produces versions like `1.1.0-beta004` (#124). `release.yml` therefore builds a pre-release as
//! NSIS only; a stable version keeps every bundle target.

fn workflow() -> String {
    std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../.github/workflows/release.yml"
    ))
    .expect("release.yml is readable")
}

/// The `args:` line of the tauri-action step.
fn tauri_args(workflow: &str) -> &str {
    workflow
        .lines()
        .find(|line| line.trim_start().starts_with("args: ${{ matrix.args }}"))
        .expect("the tauri-action step passes args")
}

#[test]
fn a_pre_release_builds_the_windows_installer_as_nsis_only() {
    let workflow = workflow();
    let args = tauri_args(&workflow);
    assert!(
        args.contains(
            "matrix.platform == 'windows-latest' && contains(env.VERSION, '-') && ' --bundles nsis'"
        ),
        "a version with a pre-release label (contains '-') on Windows must pass --bundles nsis: {args}"
    );
}

#[test]
fn a_stable_version_keeps_every_bundle_target() {
    let workflow = workflow();
    let args = tauri_args(&workflow);
    // The restriction is only added behind the pre-release condition and falls back to nothing.
    assert!(args.trim_end().ends_with("|| '' }}"));
    assert_eq!(args.matches("--bundles").count(), 1);
    let config = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
        .expect("tauri.conf.json is readable");
    let config: serde_json::Value = serde_json::from_str(&config).expect("valid JSON");
    assert_eq!(config["bundle"]["targets"], "all");
}

#[test]
fn the_version_of_the_job_is_the_one_the_condition_reads() {
    let workflow = workflow();
    assert!(
        workflow.contains("VERSION: ${{ needs.determine-version.outputs.semver }}"),
        "env.VERSION of the build job must be the GitVersion semver"
    );
}
