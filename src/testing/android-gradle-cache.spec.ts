import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
interface Workflow {
  on: { push?: { branches?: string[]; paths?: string[] } };
  jobs: Record<string, { steps: Step[] }>;
}

/** #1697: the Android jobs restore a Gradle cache, so that Maven rate limits do not fail the build. */
const load = (name: string): Workflow =>
  parse(readFileSync(resolve(__dirname, "../../.github/workflows", name), "utf8")) as Workflow;

describe.each([
  { file: "android.yml", job: "debug", writer: "refs/heads/release/next" },
  { file: "release.yml", job: "android", writer: "refs/heads/main" },
])("Gradle cache of $file", ({ file, job, writer }) => {
  const steps = load(file).jobs[job].steps;
  const at = steps.findIndex((s) => s.uses?.startsWith("gradle/actions/setup-gradle@"));
  const step = steps[at];

  it("uses setup-gradle pinned by commit SHA, with the open-source cache", () => {
    expect(step?.uses).toMatch(/@[0-9a-f]{40}$/);
    expect(step.with?.["cache-provider"]).toBe("basic");
  });

  it("saves the cache on one branch only", () => {
    expect(step.with?.["cache-read-only"]).toBe(`\${{ github.ref != '${writer}' }}`);
  });

  it("keeps the wrapper validation on", () => {
    expect(step.with?.["validate-wrappers"]).not.toBe(false);
  });

  // The cache key hashes every Gradle file below the working directory, so node_modules must not exist yet.
  it("runs after setup-java and before pnpm install", () => {
    expect(at).toBeGreaterThan(steps.findIndex((s) => s.uses?.startsWith("actions/setup-java@")));
    expect(at).toBeLessThan(steps.findIndex((s) => s.run === "pnpm install --frozen-lockfile"));
  });
});

describe("cache writer of the debug build", () => {
  it("runs on a push to release/next that changes the cache key", () => {
    const push = load("android.yml").on.push;
    expect(push?.branches).toEqual(["release/next"]);
    expect(push?.paths).toEqual([
      "src-tauri/gen/android/**/*.gradle*",
      "src-tauri/gen/android/**/gradle-wrapper.properties",
      ".github/workflows/android.yml",
    ]);
  });
});
