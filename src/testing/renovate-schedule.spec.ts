import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * #1607: Renovate ran on Mondays only, so a security fix waited up to a week and the lock file
 * maintenance ran only when the 1st of a month was a Monday.
 */
describe("schedule of Renovate", () => {
  const workflow = readFileSync(".github/workflows/renovate.yml", "utf8");
  const config = readFileSync(".github/renovate.json5", "utf8");

  it("the workflow runs every day", () => {
    const crons = [...workflow.matchAll(/^ +- cron: "([^"]+)"/gm)].map((m) => m[1]!);
    expect(crons).toEqual(["0 3-4 * * *"]);
  });

  it("security fixes come at any time, other updates on Monday", () => {
    expect(config).toMatch(/vulnerabilityAlerts: \{[^}]*schedule: \["at any time"\]/);
    expect(config).toMatch(/^ {2}schedule: \["before 6am on monday"\]/m);
  });

  // Renovate reads day of month and weekday of a cron schedule as "both": days 1-7 and Monday.
  it("the lock file maintenance is on the first Monday of the month", () => {
    expect(config).toMatch(/lockFileMaintenance: \{[^}]*schedule: \["\* 0-5 1-7 \* 1"\]/);
  });
});
