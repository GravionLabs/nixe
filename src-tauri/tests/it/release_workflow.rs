//! The release workflow: the order of the release (draft, build, check, tag and publish, close) and its build matrix.
//!
//! The Windows installer of a pre-release version must not be an MSI.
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

/// The index of the first step of `job` that `matches`.
fn step_index(
    workflow: &serde_json::Value,
    job: &str,
    matches: impl Fn(&serde_json::Value) -> bool,
) -> usize {
    steps(workflow, job)
        .iter()
        .position(matches)
        .unwrap_or_else(|| panic!("job `{job}` lacks the step"))
}

fn uses(step: &serde_json::Value, action: &str) -> bool {
    step["uses"]
        .as_str()
        .is_some_and(|uses| uses.starts_with(action))
}

fn runs(step: &serde_json::Value, needle: &str) -> bool {
    step["run"].as_str().is_some_and(|run| run.contains(needle))
}

const ON_MAIN: &str = "github.event_name == 'push' && github.ref == 'refs/heads/main'";

/// The jobs that upload into the draft.
const UPLOADING_JOBS: [&str; 3] = ["build", "extension", "android"];

/// The draft has no tag and nothing is written to the repository before the builds (#2047).
#[test]
fn the_release_is_created_as_a_draft_and_found_as_one() {
    let workflow = parsed_workflow();
    assert_eq!(needs(&workflow, "draft"), ["determine-version", "test"]);
    assert_eq!(workflow["jobs"]["draft"]["if"].as_str(), Some(ON_MAIN));
    let draft = steps(&workflow, "draft");
    assert_eq!(draft.len(), 1, "the draft job does nothing else: {draft:?}");
    assert!(uses(&draft[0], "GravionLabs/ci/tauri/draft-release@"));
    assert_eq!(
        draft[0]["with"]["version"].as_str(),
        Some("${{ needs.determine-version.outputs.semver }}")
    );
    assert_eq!(
        workflow["jobs"]["draft"]["outputs"]["release-id"].as_str(),
        Some("${{ steps.draft.outputs.release-id }}")
    );
    assert_eq!(draft[0]["id"].as_str(), Some("draft"));
    for job in UPLOADING_JOBS {
        assert!(needs(&workflow, job).contains(&"draft"), "{job}");
        // The commit of the workflow run, not the tip of the branch.
        let checkout = &steps(&workflow, job)
            [step_index(&workflow, job, |step| uses(step, "actions/checkout@"))];
        assert!(checkout["with"]["ref"].is_null(), "{job}");
    }
}

/// Only the last job writes the changelog commit and the tag, and only for the commit that was built.
#[test]
fn only_publish_release_writes_to_the_repository_and_only_for_the_built_commit() {
    let workflow = parsed_workflow();
    let jobs = workflow["jobs"].as_object().expect("release.yml has jobs");
    let writers: Vec<&str> = jobs
        .iter()
        .filter(|(_, job)| {
            job["steps"].as_array().is_some_and(|steps| {
                steps
                    .iter()
                    .any(|step| uses(step, "GravionLabs/ci/versioning/gh-release@"))
            })
        })
        .map(|(name, _)| name.as_str())
        .collect();
    assert_eq!(writers, ["publish-release"]);
    let job = "publish-release";
    let release = &steps(&workflow, job)[step_index(&workflow, job, |step| {
        uses(step, "GravionLabs/ci/versioning/gh-release@")
    })];
    assert_eq!(
        release["with"],
        serde_json::json!({
            "version": "${{ needs.determine-version.outputs.semver }}",
            "changelog-file": "CHANGELOG.md",
            "cliff-config": "cliff.toml",
            "update-changelog": "true",
            "expected-commit": "${{ github.sha }}",
            // checksums attaches it, so that SHA256SUMS lists it.
            "sbom": "false",
            // The jobs close-issues and close-milestones do it.
            "close-issues": "false",
            "close-milestones": "false",
            "token": "${{ secrets.GH_PAT }}",
        }),
        "publish stays at its default: gh-release publishes the draft"
    );
    assert!(release.get("if").is_none());
    assert!(release.get("continue-on-error").is_none());
    let text = workflow.to_string();
    for forbidden in ["draft=false", "git push", "git tag"] {
        assert!(!text.contains(forbidden), "{forbidden}");
    }
}

/// SHA256SUMS and the attestations cover the SBOM, so it is attached before them (#2047).
#[test]
fn the_sbom_is_attached_before_the_checksums_are_written() {
    let workflow = parsed_workflow();
    let job = "checksums";
    let generate = step_index(&workflow, job, |step| {
        uses(step, "GravionLabs/ci/sbom/generate@")
    });
    let file = "${{ runner.temp }}/sbom.spdx.json";
    assert_eq!(
        steps(&workflow, job)[generate]["with"]["output-file"].as_str(),
        Some(file)
    );
    let upload = step_index(&workflow, job, |step| {
        runs(
            step,
            r#"gh release upload "v$VERSION" "$RUNNER_TEMP/sbom.spdx.json""#,
        )
    });
    let sums = step_index(&workflow, job, |step| {
        runs(step, "scripts/release-checksums.sh")
    });
    assert!(generate < upload && upload < sums);
    assert!(needs(&workflow, job).contains(&"draft"));
}

/// publish-release checks the assets of the draft, then runs gh-release, which tags and publishes (#2047);
/// closing is left to its own jobs (#1861).
#[test]
fn publish_release_checks_then_publishes_and_closes_nothing() {
    let workflow = parsed_workflow();
    let job = "publish-release";
    let check = step_index(&workflow, job, |step| {
        runs(step, "node scripts/check-release-assets.mts")
    });
    let publish = step_index(&workflow, job, |step| {
        uses(step, "GravionLabs/ci/versioning/gh-release@")
    });
    assert!(
        check < publish,
        "the assets are checked before anything is written"
    );
    assert!(
        steps(&workflow, job)[check]["run"]
            .as_str()
            .is_some_and(|run| run.contains("set -euo pipefail")),
        "a failed lookup fails the check"
    );
    for other in [
        "determine-version",
        "draft",
        "build",
        "extension",
        "android",
        "checksums",
    ] {
        assert!(
            needs(&workflow, job).contains(&other),
            "publish-release must wait for {other}"
        );
    }
    // Without a status function: a failed or skipped job before it skips this one.
    assert_eq!(workflow["jobs"][job]["if"].as_str(), Some(ON_MAIN));
    assert!(
        !steps(&workflow, job)
            .iter()
            .any(|step| uses(step, "GravionLabs/ci/versioning/close-")),
        "closing must not share the job and its limit with publishing"
    );
    assert_eq!(
        workflow["jobs"][job]["permissions"],
        serde_json::json!({ "contents": "write" })
    );
}

/// The jobs a job waits for.
fn needs<'a>(workflow: &'a serde_json::Value, job: &str) -> Vec<&'a str> {
    workflow["jobs"][job]["needs"]
        .as_array()
        .unwrap_or_else(|| panic!("job `{job}` has needs"))
        .iter()
        .filter_map(|need| need.as_str())
        .collect()
}

/// The closing jobs with the action each one runs.
const CLOSING_JOBS: [(&str, &str); 2] = [
    (
        "close-issues",
        "GravionLabs/ci/versioning/close-release-issues@v1",
    ),
    (
        "close-milestones",
        "GravionLabs/ci/versioning/close-milestones@v1",
    ),
];

/// Both run only after the release is public and neither waits for the other (#1861).
#[test]
fn issues_and_milestones_close_in_jobs_of_their_own_after_publishing() {
    let workflow = parsed_workflow();
    for (job, action) in CLOSING_JOBS {
        step_index(&workflow, job, |step| uses(step, action));
        // determine-version only hands over the version.
        assert_eq!(
            needs(&workflow, job),
            ["determine-version", "publish-release"],
            "{job}"
        );
        // Without a status function the condition keeps the implicit success() of the needed jobs.
        assert_eq!(
            workflow["jobs"][job]["if"].as_str(),
            Some("github.event_name == 'push' && github.ref == 'refs/heads/main'"),
            "{job} runs only after a successful publish"
        );
        // The actions get GH_PAT, so GITHUB_TOKEN needs nothing.
        assert_eq!(
            workflow["jobs"][job]["permissions"],
            serde_json::json!({}),
            "{job}"
        );
        let step = &steps(&workflow, job)[step_index(&workflow, job, |step| uses(step, action))];
        assert_eq!(step["with"]["token"], "${{ secrets.GH_PAT }}", "{job}");
        assert_eq!(step["continue-on-error"].as_bool(), Some(true), "{job}");
    }
}

/// A job that reaches its own limit is cancelled and so is the run; the limit of the step only fails the step,
/// which `continue-on-error` turns into a warning (#1861).
#[test]
fn closing_the_issues_warns_at_its_own_limit_instead_of_cancelling_the_run() {
    let workflow = parsed_workflow();
    let (job, action) = CLOSING_JOBS[0];
    let close = step_index(&workflow, job, |step| uses(step, action));
    let step = &steps(&workflow, job)[close];
    let step_limit = step["timeout-minutes"].as_u64().expect("a step limit");
    let job_limit = workflow["jobs"][job]["timeout-minutes"]
        .as_u64()
        .expect("a job limit");
    assert!(step_limit < job_limit, "{step_limit} < {job_limit}");
    let id = step["id"].as_str().expect("the step has an id");
    let warn = step_index(&workflow, job, |step| runs(step, "::warning::"));
    assert!(close < warn);
    assert_eq!(
        steps(&workflow, job)[warn]["if"].as_str(),
        Some(format!("steps.{id}.outcome == 'failure'").as_str())
    );
}

/// Every file of SHA256SUMS and SHA256SUMS itself get a build provenance attestation (#1602).
#[test]
fn the_release_assets_are_attested_after_their_checksums_were_written() {
    let workflow = parsed_workflow();
    let job = "checksums";
    let written = step_index(&workflow, job, |step| {
        runs(step, "scripts/release-checksums.sh")
    });
    let attests: Vec<(usize, &serde_json::Value)> = steps(&workflow, job)
        .iter()
        .enumerate()
        .filter(|(_, step)| uses(step, "actions/attest-build-provenance@"))
        .collect();
    for (index, step) in &attests {
        assert!(written < *index, "SHA256SUMS is written before attesting");
        let (_, pin) = step["uses"]
            .as_str()
            .and_then(|uses| uses.split_once('@'))
            .expect("an action reference");
        assert!(
            pin.len() == 40 && pin.chars().all(|c| c.is_ascii_hexdigit()),
            "attest-build-provenance is pinned to a commit SHA: {pin}"
        );
    }
    let sums = "${{ runner.temp }}/assets/SHA256SUMS";
    for input in ["subject-checksums", "subject-path"] {
        assert!(
            attests
                .iter()
                .any(|(_, step)| step["with"][input].as_str() == Some(sums)),
            "no attest step with {input}: {sums}"
        );
    }
}

#[test]
fn only_the_job_that_attests_may_request_an_oidc_token() {
    let workflow = parsed_workflow();
    assert_eq!(
        workflow["permissions"],
        serde_json::json!({}),
        "no workflow-wide permissions"
    );
    let jobs = workflow["jobs"].as_object().expect("release.yml has jobs");
    for permission in ["id-token", "attestations"] {
        let mut granted: Vec<&str> = jobs
            .iter()
            .filter(|(_, job)| job["permissions"][permission].as_str() == Some("write"))
            .map(|(name, _)| name.as_str())
            .collect();
        granted.sort_unstable();
        assert_eq!(granted, ["checksums"], "{permission}: write");
    }
}

#[test]
fn the_version_of_the_job_is_the_one_the_condition_reads() {
    let workflow = workflow();
    assert!(
        workflow.contains("VERSION: ${{ needs.determine-version.outputs.semver }}"),
        "env.VERSION of the build job must be the GitVersion semver"
    );
}

/// The signing secrets of the APK reach one step (#1606), which runs after the build and calls only
/// the tools of the SDK.
#[test]
fn only_the_signing_step_gets_the_android_signing_secrets() {
    let workflow = parsed_workflow();
    let android = steps(&workflow, "android");
    let holders: Vec<&str> = android
        .iter()
        .filter(|step| {
            // `!= ''` hands a step only whether the secret is set.
            step.to_string()
                .split("secrets.ANDROID_")
                .skip(1)
                .any(|after| {
                    !after
                        .trim_start_matches(|c: char| c.is_ascii_uppercase() || c == '_')
                        .starts_with(" != ''")
                })
        })
        .map(|step| step["name"].as_str().unwrap_or("unnamed"))
        .collect();
    assert_eq!(holders, ["Sign the APK"]);
    assert!(!workflow["jobs"]["android"]["env"]
        .to_string()
        .contains("secrets."));

    let build = step_index(&workflow, "android", |s| runs(s, "tauri android build"));
    let sign = step_index(&workflow, "android", |s| runs(s, "apksigner\" sign"));
    assert!(build < sign);
    let script = android[sign]["run"].as_str().expect("a script");
    assert!(script.find("zipalign").unwrap() < script.find("apksigner\" sign").unwrap());
    for dependency_code in ["pnpm", "cargo", "gradle", "node", "GITHUB_ENV"] {
        assert!(!script.contains(dependency_code), "{dependency_code}");
    }
}

/// The JVM unit tests of the Kotlin code (#1952) run on every run that builds the debug APK, and
/// after the build, which writes the generated Kotlin and Gradle files.
#[test]
fn the_android_job_runs_the_kotlin_unit_tests_after_the_build() {
    let android: serde_json::Value = serde_yaml_ng::from_str(
        &std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../.github/workflows/android.yml"
        ))
        .expect("android.yml is readable"),
    )
    .expect("android.yml is valid YAML");
    let build = step_index(&android, "debug", |s| {
        runs(s, "tauri android build --debug")
    });
    let test = step_index(&android, "debug", |s| {
        runs(s, "./gradlew :app:testArm64DebugUnitTest")
    });
    assert!(build < test);
    let step = &steps(&android, "debug")[test];
    assert_eq!(step["working-directory"], "src-tauri/gen/android");
    // A failing test fails the job, and no condition skips the step.
    assert!(step.get("if").is_none());
    assert!(step.get("continue-on-error").is_none());
}

#[test]
fn every_job_that_runs_gradle_validates_the_wrapper_first() {
    let android: serde_json::Value = serde_yaml_ng::from_str(
        &std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../.github/workflows/android.yml"
        ))
        .expect("android.yml is readable"),
    )
    .expect("android.yml is valid YAML");
    for (workflow, job) in [(parsed_workflow(), "android"), (android, "debug")] {
        let check = step_index(&workflow, job, |s| {
            uses(s, "gradle/actions/wrapper-validation")
        });
        // Both jobs build through the script that repeats after a refusal of a Maven repository (#1933).
        let build = step_index(&workflow, job, |s| {
            runs(s, "build-with-retry.mts pnpm tauri android build")
        });
        assert!(check < build);
    }
}
