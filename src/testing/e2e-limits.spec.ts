import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

/**
 * #427: `pnpm e2e` hung in the CI because `ng serve` outlived the shell around it. A hang must be a
 * red job with a named test: Playwright ends the run (`globalTimeout`) and stops the server with
 * SIGTERM, and the job ends after 10 minutes at the latest.
 */
describe("limits of the e2e run", () => {
  const config = readFileSync("playwright.config.ts", "utf8");
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");

  it("the global timeout of Playwright is below the 10 minutes of the job", () => {
    expect(config).toMatch(/globalTimeout: process\.env\["CI"\] \? 8 \* 60_000/);
    expect(ci).toMatch(/e2e:[\s\S]*?timeout-minutes: 10/);
  });

  // #1199: the jobs of the matrix name their projects, so a project without a job would never run.
  it("every Playwright project runs in a job of the CI, with all its shards", () => {
    const projects = [...config.matchAll(/\{\s*name: "(\w+)"/g)].map((m) => m[1]!);
    expect(projects).toEqual(["light", "dark", "webkit"]);
    const tests = [...ci.matchAll(/^ +tests: (--project.*)$/gm)].map((m) => m[1]!);
    for (const project of projects) {
      const shards = tests
        .filter((t) => t.split(" ").includes(`--project=${project}`))
        .map((t) => /--shard=(\S+)/.exec(t)?.[1] ?? "1/1");
      const total = Number(shards[0]?.split("/")[1]);
      expect(shards).toEqual(Array.from({ length: total }, (_, i) => `${i + 1}/${total}`));
    }
  });

  it("the web server is stopped with SIGTERM", () => {
    expect(config).toContain('gracefulShutdown: { signal: "SIGTERM"');
  });
});

/** #2063: the dark theme runs only what depends on it, and everything before a release. */
describe("the tests of the dark project", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const darkGrep = async (all: string): Promise<RegExp> => {
    vi.stubEnv("E2E_DARK_ALL", all);
    vi.resetModules();
    const { default: config } = await import("../../playwright.config");
    return config.projects!.find(({ name }) => name === "dark")!.grep as RegExp;
  };

  it("are those tagged @theme", async () => {
    const grep = await darkGrep("");
    expect(grep.test("dark a.e2e.ts a test @theme")).toBe(true);
    expect(grep.test("dark a.e2e.ts a test")).toBe(false);
  });

  it("are all of them with E2E_DARK_ALL", async () => {
    expect((await darkGrep("1")).test("dark a.e2e.ts a test")).toBe(true);
  });

  interface Job {
    needs?: string[];
    if?: string;
    strategy?: { matrix: { shard: number[] } };
    steps: { run?: string; env?: Record<string, string> }[];
  }
  const jobs = (file: string) =>
    (parse(readFileSync(`.github/workflows/${file}`, "utf8")) as { jobs: Record<string, Job> })
      .jobs;

  it("the release runs both themes completely, and the draft waits for it", () => {
    const { e2e, draft } = jobs("release.yml");
    expect(draft!.needs).toContain("e2e");
    expect(e2e!.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/main'");
    const run = e2e!.steps.find((step) => step.run?.startsWith("pnpm e2e"))!;
    expect(run.env).toEqual({ E2E_DARK_ALL: "1", SHARD: "${{ matrix.shard }}" });
    expect(run.run).toBe('pnpm e2e --project=light --project=dark --shard="$SHARD/2"');
    expect(e2e!.strategy!.matrix.shard).toEqual([1, 2]);
  });

  it("no other workflow asks for all", () => {
    const others = readdirSync(".github/workflows").filter((file) => file !== "release.yml");
    for (const file of others) {
      expect(readFileSync(`.github/workflows/${file}`, "utf8"), file).not.toContain("E2E_DARK_ALL");
    }
  });
});
