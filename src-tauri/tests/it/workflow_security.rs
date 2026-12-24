//! Token handling of all GitHub workflows (#1604). actionlint and zizmor lint `.github/` in the
//! `pr-checks` workflow; these tests keep the decisions that the linters do not require.

use serde_json::Value;
use std::path::Path;

fn workflows_dir() -> &'static Path {
    Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../.github/workflows"))
}

/// The parsed workflow (YAML) as a JSON value, so the tests can address keys by path.
fn parsed(name: &str) -> Value {
    let text = std::fs::read_to_string(workflows_dir().join(name)).expect("workflow is readable");
    serde_yaml_ng::from_str(&text).expect("workflow is valid YAML")
}

/// Every workflow file with its jobs.
fn jobs() -> Vec<(String, Value)> {
    let mut jobs = Vec::new();
    for entry in std::fs::read_dir(workflows_dir()).expect("workflows directory") {
        let file = entry.expect("directory entry").file_name();
        let file = file.to_str().expect("UTF-8 file name");
        for (name, job) in parsed(file)["jobs"].as_object().expect("jobs") {
            jobs.push((format!("{file}: {name}"), job.clone()));
        }
    }
    jobs
}

fn steps(job: &Value) -> impl Iterator<Item = &Value> {
    job["steps"].as_array().into_iter().flatten()
}

#[test]
fn no_checkout_keeps_the_token_in_the_git_config() {
    let mut checkouts = 0;
    for (name, job) in jobs() {
        for step in steps(&job) {
            if step["uses"]
                .as_str()
                .is_some_and(|uses| uses.starts_with("actions/checkout@"))
            {
                checkouts += 1;
                // No workflow pushes with the token of a checkout.
                assert_eq!(
                    step["with"]["persist-credentials"].as_bool(),
                    Some(false),
                    "{name}"
                );
            }
        }
    }
    assert!(checkouts > 0);
}

#[test]
fn no_script_of_the_release_workflow_expands_an_expression() {
    let workflow = parsed("release.yml");
    for (name, job) in workflow["jobs"].as_object().expect("jobs") {
        for run in steps(job).filter_map(|step| step["run"].as_str()) {
            assert!(!run.contains("${{"), "{name}: pass it through env: {run}");
        }
    }
}

#[test]
fn every_release_job_names_its_permissions() {
    let workflow = parsed("release.yml");
    for (name, job) in workflow["jobs"].as_object().expect("jobs") {
        assert!(job["permissions"].is_object(), "{name}");
    }
}

#[test]
fn pages_grants_write_only_to_the_job_of_a_push() {
    let workflow = parsed("pages.yml");
    assert_eq!(workflow["permissions"], serde_json::json!({}));
    let jobs = workflow["jobs"].as_object().expect("jobs");
    for (name, job) in jobs {
        let writes = job["permissions"]
            .as_object()
            .expect("job permissions")
            .values()
            .any(|level| level == "write");
        if writes {
            assert_eq!(
                job["if"].as_str(),
                Some("github.event_name == 'push'"),
                "{name}"
            );
        }
    }
    // Every other event still builds the site.
    assert_eq!(
        jobs["dry-run"]["if"].as_str(),
        Some("github.event_name != 'push'")
    );
}

#[test]
fn the_pull_request_checks_lint_the_workflows_against_an_empty_baseline() {
    let workflow = parsed("pr-checks.yml");
    assert_eq!(
        workflow["jobs"]["pr-checks"]["with"]["workflows"].as_bool(),
        Some(true)
    );
    let baseline = std::fs::read_to_string(workflows_dir().join("../workflows-baseline.json"))
        .expect("the baseline file of the workflows job exists");
    let baseline: Value = serde_json::from_str(&baseline).expect("valid JSON");
    assert_eq!(baseline, serde_json::json!({}));
}
