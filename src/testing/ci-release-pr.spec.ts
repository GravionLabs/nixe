import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #1203: the release pull request (release/next -> main) runs no check again. Skipped jobs count as
 * green, so its required check `ci` must take over the run of the commit on release/next instead.
 */
describe("ci of the release pull request", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const job = (id: string): string =>
    new RegExp(`^  ${id}:\\n(?: {3,}.*\\n|\\n|  #.*\\n)*`, "m").exec(ci)![0];

  it.each(["changes", "checks", "frontend", "e2e"])("skips the job %s", (id) => {
    expect(job(id)).toMatch(/^ {4}if: github\.head_ref != 'release\/next'\n/m);
  });

  it("needs the checks in the ci job, whose skipped result counts as passed (#1701)", () => {
    expect(job("ci")).toMatch(/^ {4}needs: \[[^\]]*\bchecks\b[^\]]*\]\n/m);
    expect(job("ci")).toContain("success|skipped) ;;");
  });

  // #2060: the run of the newest push goes to its end and one waits for it.
  it("cancels the older run of every ref but release/next", () => {
    expect((parse(ci) as { concurrency: unknown }).concurrency).toEqual({
      group: "ci-${{ github.workflow }}-${{ github.ref }}",
      "cancel-in-progress": "${{ github.ref != 'refs/heads/release/next' }}",
    });
  });

  // #2060: a run of release/next (up to 24 minutes) may first wait for an older one.
  it("waits at least 90 minutes for that run and ends before the timeout of the job", () => {
    const polls = Number(/for i in \$\(seq (\d+)\); do/.exec(job("ci"))![1]);
    const seconds = Number(/^ +sleep (\d+)$/m.exec(job("ci"))![1]);
    const timeout = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(job("ci"))![1]);
    const waited = (polls * seconds) / 60;
    expect(waited).toBeGreaterThanOrEqual(90);
    expect(timeout).toBeGreaterThan(waited);
  });

  it("waits for the run on release/next and never only looks at the skipped jobs", () => {
    const steps = job("ci").split(/^ {6}- /m);
    const wait = steps.find((s) => s.startsWith("name: Wait for the run on release/next"))!;
    expect(wait).toContain("if: github.head_ref == 'release/next'");
    expect(wait).toContain('.event != "pull_request" and .head_branch == "release/next"');
    expect(wait.trimEnd()).toMatch(/exit 1$/);
    const needed = steps.find((s) => s.includes("RESULTS"))!;
    expect(needed).toContain("if: github.head_ref != 'release/next'");
  });
});
