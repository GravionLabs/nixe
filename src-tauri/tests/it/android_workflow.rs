//! The Android jobs of the workflows: the signing of the APK in `release.yml`, and the Gradle wrapper
//! check and the Kotlin unit tests in `android.yml`.

use crate::release_workflow::{parsed_workflow, runs, step_index, steps, uses};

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
