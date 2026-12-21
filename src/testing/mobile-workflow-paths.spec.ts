import { readFileSync } from "node:fs";
import { matchesGlob, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/** #1703: the iOS and Android builds skip a pull request whose src-tauri/ changes are only test code. */
const WORKFLOWS = [".github/workflows/ios.yml", ".github/workflows/android.yml"];
const ROOT = resolve(__dirname, "../..");
const TEST_ONLY = [
  "!src-tauri/tests/**",
  "!src-tauri/src/**/tests/**",
  "!src-tauri/src/**/tests.rs",
];

interface Trigger {
  push?: { branches?: string[]; paths?: string[] };
  pull_request: { paths: string[] };
}

const triggerOf = (file: string): Trigger =>
  (parse(readFileSync(resolve(ROOT, file), "utf8")) as { on: Trigger }).on;

const pathsOf = (file: string): string[] => triggerOf(file).pull_request.paths;

/** GitHub's `paths` filter: a file runs the workflow when the last pattern it matches is a positive one. */
const triggers = (paths: string[], file: string): boolean => {
  let included = false;
  for (const pattern of paths) {
    const negated = pattern.startsWith("!");
    if (!matchesGlob(file, negated ? pattern.slice(1) : pattern)) continue;
    included = !negated;
  }
  return included;
};

describe.each(WORKFLOWS)("path filter of %s", (file) => {
  const paths = pathsOf(file);

  it("excludes the test code of src-tauri after src-tauri/**, in this order", () => {
    const at = paths.indexOf("src-tauri/**");
    expect(at).toBeGreaterThan(-1);
    expect(paths.slice(at + 1, at + 1 + TEST_ONLY.length)).toEqual(TEST_ONLY);
  });

  it.each([
    "src-tauri/tests/release_workflow.rs",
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

/** #1608: only a run on the base branch saves the cargo cache, so the workflows also run on a push to release/next. */
describe.each(WORKFLOWS)("cache writer of %s", (file) => {
  it("runs on a push to release/next for the paths of the pull request", () => {
    expect(triggerOf(file).push).toEqual({
      branches: ["release/next"],
      paths: pathsOf(file),
    });
  });
});

// The check of the mod tests declarations below src-tauri/src is the Rust test src-tauri/tests/test_modules.rs (#1701).
