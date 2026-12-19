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

/// The parsed workflow (YAML) as a JSON value, so the tests can address keys by path.
fn parsed_workflow() -> serde_json::Value {
    serde_yaml_ng::from_str(&workflow()).expect("release.yml is valid YAML")
}

#[test]
fn runs_on_main_queue_per_ref_and_only_a_pull_request_cancels_its_predecessor() {
    let workflow = parsed_workflow();
    let concurrency = &workflow["concurrency"];
    assert!(
        concurrency["group"]
            .as_str()
            .is_some_and(|group| group.contains("github.ref")),
        "the workflow needs a top-level concurrency group per ref: {concurrency}"
    );
    assert_eq!(
        concurrency["cancel-in-progress"].as_str(),
        Some("${{ github.event_name == 'pull_request' }}"),
        "only a pull_request run may cancel its predecessor; runs on main are queued"
    );
}

#[test]
fn every_job_of_the_release_workflow_has_a_timeout() {
    let workflow = parsed_workflow();
    let jobs = workflow["jobs"].as_object().expect("release.yml has jobs");
    assert!(!jobs.is_empty());
    for (name, job) in jobs {
        assert!(
            job["timeout-minutes"]
                .as_u64()
                .is_some_and(|minutes| minutes > 0),
            "job `{name}` of release.yml needs timeout-minutes"
        );
    }
}

/// The steps of a job.
fn steps<'a>(workflow: &'a serde_json::Value, job: &str) -> &'a [serde_json::Value] {
    workflow["jobs"][job]["steps"]
        .as_array()
        .unwrap_or_else(|| panic!("job `{job}` has steps"))
}

/// Without `tagName`, tauri-action writes `releases/latest/download/<file>` into latest.json (#1599).
#[test]
fn the_updater_manifest_links_to_the_tag_of_its_own_release() {
    let workflow = parsed_workflow();
    let with = &steps(&workflow, "build")
        .iter()
        .find(|step| {
            step["uses"]
                .as_str()
                .is_some_and(|uses| uses.starts_with("tauri-apps/tauri-action@"))
        })
        .expect("the build job runs tauri-action")["with"];
    assert!(with["releaseId"].is_string());
    assert_eq!(
        with["tagName"].as_str(),
        Some("${{ env.PUBLISH == 'true' && format('v{0}', env.VERSION) || '' }}"),
        "tauri-action needs the tag of the release whenever it gets its releaseId"
    );
}

#[test]
fn a_release_is_published_only_after_the_urls_of_latest_json_were_checked() {
    let workflow = parsed_workflow();
    let script = steps(&workflow, "checksums")
        .iter()
        .filter_map(|step| step["run"].as_str())
        .find(|run| run.contains("latest.json"))
        .expect("the checksums job checks latest.json");
    assert!(script.contains("set -euo pipefail"), "{script}");
    assert!(
        script
            .contains(r#"prefix="https://github.com/$GITHUB_REPOSITORY/releases/download/$tag/""#),
        "{script}"
    );
    assert!(script.contains("jq -e"), "{script}");
    assert!(
        workflow["jobs"]["publish-release"]["needs"]
            .as_array()
            .is_some_and(|needs| needs.iter().any(|job| job == "checksums")),
        "publish-release must wait for the check"
    );
}

#[test]
fn the_version_of_the_job_is_the_one_the_condition_reads() {
    let workflow = workflow();
    assert!(
        workflow.contains("VERSION: ${{ needs.determine-version.outputs.semver }}"),
        "env.VERSION of the build job must be the GitVersion semver"
    );
}
