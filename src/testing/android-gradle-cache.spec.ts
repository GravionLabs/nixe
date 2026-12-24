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
  { file: "android.yml", job: "debug", readOnly: "${{ github.ref != 'refs/heads/release/next' }}" },
  // #1872: the release saves none, it would not fit beside the caches of release/next.
  { file: "release.yml", job: "android", readOnly: true },
])("Gradle cache of $file", ({ file, job, readOnly }) => {
  const steps = load(file).jobs[job].steps;
  const at = steps.findIndex((s) => s.uses?.startsWith("gradle/actions/setup-gradle@"));
  const step = steps[at];

  it("uses setup-gradle pinned by commit SHA, with the open-source cache", () => {
    expect(step?.uses).toMatch(/@[0-9a-f]{40}$/);
    expect(step.with?.["cache-provider"]).toBe("basic");
  });

  it("saves the cache on release/next at most", () => {
    expect(step.with?.["cache-read-only"]).toBe(readOnly);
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
