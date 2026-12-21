import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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

  it("waits for the run on release/next and never only looks at the skipped jobs", () => {
    const steps = job("ci").split(/^ {6}- /m);
    const wait = steps.find((s) => s.startsWith("name: Wait for the run on release/next"))!;
    expect(wait).toContain("if: github.head_ref == 'release/next'");
    expect(wait).toContain('.event != "pull_request" and .head_branch == "release/next"');
    expect(wait.trimEnd()).toMatch(/exit 1$/);
    const needed = steps.find((s) => s.includes("RESULTS"))!;
    expect(needed).toContain("if: github.head_ref != 'release/next'");
  });

  it("saves no cargo cache on a pull request", () => {
    const release = readFileSync(".github/workflows/release.yml", "utf8");
    // release.yml: test, build and android (#1530).
    for (const [text, ref, count] of [
      [ci, "release/next", 3],
      [release, "main", 3],
    ] as const) {
      const setups = text.split("GravionLabs/ci/rust/setup@v1").slice(1);
      expect(setups).toHaveLength(count);
      for (const setup of setups)
        expect(setup.split("      - ")[0]).toContain(
          `cache-save: \${{ github.ref == 'refs/heads/${ref}' }}`,
        );
    }
  });
});
