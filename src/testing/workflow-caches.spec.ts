import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #1872: the 10 GB of caches of the repository hold those of release/next, which pull requests restore. Which
 * workflow and event may save one is listed here; docs/releasing.md has the sizes.
 */
interface Step {
  uses?: string;
  if?: string;
  with?: Record<string, unknown>;
}
interface Workflow {
  env?: Record<string, unknown>;
  jobs: Record<string, { env?: Record<string, unknown>; steps?: Step[] }>;
}

const ROOT = resolve(__dirname, "../..");
const load = <T>(file: string): T => parse(readFileSync(resolve(ROOT, file), "utf8")) as T;
const workflows = readdirSync(resolve(ROOT, ".github/workflows")).map(
  (name) => [name, load<Workflow>(`.github/workflows/${name}`)] as const,
);
const steps = workflows.flatMap(([file, workflow]) =>
  Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) =>
    steps.map((step) => ({ at: `${file} ${job}`, uses: step.uses ?? "", with: step.with ?? {} })),
  ),
);
const using = (prefix: string) => steps.filter((s) => s.uses.startsWith(prefix));

const NEXT = "${{ github.ref == 'refs/heads/release/next' }}";
const MAIN_PUSH = "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}";

describe("cache writers of the workflows", () => {
  it("lets no setup action save a cache by itself", () => {
    for (const s of [...using("actions/setup-node@"), ...using("actions/setup-java@")]) {
      expect(s.with["cache"], s.at).toBeUndefined();
    }
    expect(using("actions/cache")).toEqual([]);
  });

  it("saves the cargo target directories on release/next only", () => {
    const writers = using("GravionLabs/ci/rust/setup@").filter((s) => s.with["cache"] !== "false");
    expect(writers.map((s) => [s.at, s.with["cache-save"]])).toEqual([
      ["android.yml debug", NEXT],
      ["ci.yml rust", NEXT],
      ["ci.yml rust-platform", NEXT],
      ["ci.yml pdf-export", NEXT],
      ["ci.yml start-check", NEXT],
      ["ios.yml simulator", NEXT],
    ]);
  });

  it("saves only the downloaded crates in the release, from the build of a push to main", () => {
    const caches = using("Swatinem/rust-cache@");
    expect(caches.map((s) => [s.at, s.with["save-if"]])).toEqual([
      ["release.yml test", "false"],
      ["release.yml build", MAIN_PUSH],
      ["release.yml android", "false"],
    ]);
    for (const s of caches) {
      expect(s.with["cache-targets"], s.at).toBe("false");
      expect(s.with["shared-key"], s.at).toBe("release-registry");
    }
  });

  // rust-cache hashes the CARGO_* variables into the key: a job with its own ones finds nothing.
  it("gives the release jobs the same cargo variables", () => {
    const release = load<Workflow>(".github/workflows/release.yml");
    expect(release.env).toEqual({ CARGO_INCREMENTAL: 0 });
    for (const [id, job] of Object.entries(release.jobs)) {
      expect(
        Object.keys(job.env ?? {}).filter((name) => name.startsWith("CARGO_")),
        id,
      ).toEqual([]);
    }
  });

  it("saves the Gradle cache on release/next only", () => {
    expect(
      using("gradle/actions/setup-gradle@").map((s) => [s.at, s.with["cache-read-only"]]),
    ).toEqual([
      ["android.yml debug", "${{ github.ref != 'refs/heads/release/next' }}"],
      ["release.yml android", true],
    ]);
  });

  it("restores the pnpm store in every job that installs with pnpm, save the ones listed", () => {
    const jobs = (prefix: string) => using(prefix).map((s) => s.at);
    const cached = jobs("./.github/actions/pnpm-cache");
    // testflight.yml builds from the lockfiles alone; renovate-config.yml only validates the Renovate config.
    expect(jobs("pnpm/action-setup@").filter((at) => !cached.includes(at))).toEqual([
      "renovate-config.yml validate",
      "testflight.yml archive",
    ]);
  });

  it("saves the pnpm store on release/next only, never for a pull request", () => {
    const action = load<{ runs: { steps: Step[] } }>(".github/actions/pnpm-cache/action.yml");
    const caches = action.runs.steps.filter((s) => s.uses?.startsWith("actions/cache"));
    expect(caches.map((s) => [s.uses!.split("@")[0], s.if])).toEqual([
      [
        "actions/cache",
        "github.event_name != 'pull_request' && github.ref == 'refs/heads/release/next'",
      ],
      [
        "actions/cache/restore",
        "github.event_name == 'pull_request' || github.ref != 'refs/heads/release/next'",
      ],
    ]);
    expect(caches[1].with).toEqual(caches[0].with);
  });
});
