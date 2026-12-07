import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
    const projects = [...config.matchAll(/\{ name: "(\w+)"/g)].map((m) => m[1]!);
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
