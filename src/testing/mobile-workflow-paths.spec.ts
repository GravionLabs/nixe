import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { triggers } from "../../test/helpers/workflow-paths";

/** #1703: the iOS and Android builds skip a push to release/next whose src-tauri/ changes are only test code. */
const WORKFLOWS = [".github/workflows/ios.yml", ".github/workflows/android.yml"];
const ROOT = resolve(__dirname, "../..");
const TEST_ONLY = [
  "!src-tauri/tests/**",
  "!src-tauri/src/**/tests/**",
  "!src-tauri/src/**/tests.rs",
];

interface Workflow {
  on: {
    push: { branches: string[]; paths: string[] };
    pull_request: { types?: string[]; paths?: string[] };
    workflow_call: null;
  };
  concurrency: { group: string; "cancel-in-progress": string };
  jobs: Record<string, { if?: string }>;
}

const workflow = (file: string): Workflow =>
  parse(readFileSync(resolve(ROOT, file), "utf8")) as Workflow;

const pathsOf = (file: string): string[] => workflow(file).on.push.paths;

describe.each(WORKFLOWS)("path filter of %s", (file) => {
  const paths = pathsOf(file);

  it("excludes the test code of src-tauri after src-tauri/**, in this order", () => {
    const at = paths.indexOf("src-tauri/**");
    expect(at).toBeGreaterThan(-1);
    expect(paths.slice(at + 1, at + 1 + TEST_ONLY.length)).toEqual(TEST_ONLY);
  });

  it.each([
    "src-tauri/tests/it/release_workflow.rs",
    "src-tauri/src/gitsync/tests/fast_forward.rs",
    "src-tauri/src/gitsync/tests.rs",
  ])("does not run for the test file %s", (changed) => {
    expect(triggers(paths, changed)).toBe(false);
  });

  it.each([
    "src-tauri/src/gitsync.rs",
    "src-tauri/Cargo.toml",
    "src-tauri/gen/apple/project.pbxproj",
    "src-tauri/gen/android/app/build.gradle.kts",
  ])("still runs for the app file %s", (changed) => {
    expect(triggers(paths, changed)).toBe(true);
  });
});

/** #1608: only a run on the base branch saves the caches, so every change of the app runs there. */
describe.each(WORKFLOWS)("triggers of %s", (file) => {
  const { on, concurrency, jobs } = workflow(file);

  it("runs on a push to release/next", () => {
    expect(on.push.branches).toEqual(["release/next"]);
  });

  // #2052: a pull request runs it through ci.yml (ci-changes.spec.ts) or with the label.
  it("runs on a pull request by itself only for the label build:mobile", () => {
    expect(on).toHaveProperty("workflow_call");
    expect(on.pull_request).toEqual({ types: ["labeled"] });
    expect(Object.values(jobs).map((job) => job.if)).toEqual([
      "github.event.action != 'labeled' || github.event.label.name == 'build:mobile'",
    ]);
  });

  it("keeps the event of a label out of the group of any other run", () => {
    const platform = basename(file, ".yml");
    expect(concurrency.group).toBe(
      `${platform}-\${{ github.ref }}-\${{ github.event.label.name }}`,
    );
  });

  // #2060: the run of the newest push goes to its end and one waits for it.
  it("cancels the older run of every ref but release/next", () => {
    expect(concurrency["cancel-in-progress"]).toBe(
      "${{ github.ref != 'refs/heads/release/next' }}",
    );
  });
});

// The check of the mod tests declarations below src-tauri/src is the Rust test src-tauri/tests/it/test_modules.rs (#1701).
