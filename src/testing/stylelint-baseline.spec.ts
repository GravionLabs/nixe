import { readFileSync } from "node:fs";
import stylelint from "stylelint";
import { describe, expect, it } from "vitest";

/**
 * #1389: the violations `src/styles.scss` had when Stylelint reached it are frozen in
 * `scripts/lint/stylelint-suppressions.json`. Stylelint reports a rule once a file exceeds its
 * count, but keeps quiet about a count that is too high; this spec closes that gap.
 */
type Baseline = Record<string, Record<string, { count: number }>>;

// Lower this with the baseline when a color moves to a token. Never raise it.
const CEILING = 59;

describe("Stylelint baseline", () => {
  const baseline = JSON.parse(
    readFileSync("scripts/lint/stylelint-suppressions.json", "utf8"),
  ) as Baseline;

  it("holds exactly the violations of the frozen files, so a removed one cannot come back", async () => {
    const { results } = await stylelint.lint({ files: Object.keys(baseline) });
    const actual: Baseline = {};
    for (const file of Object.keys(baseline)) actual[file] = {};
    for (const { source, warnings } of results) {
      const rules = actual[Object.keys(baseline).find((file) => source!.endsWith(file))!]!;
      for (const { rule } of warnings) (rules[rule] ??= { count: 0 }).count += 1;
    }
    expect(actual).toEqual(baseline);
  }, 60_000);

  it("freezes only src/styles.scss and only shrinks", () => {
    expect(Object.keys(baseline)).toEqual(["src/styles.scss"]);
    const total = Object.values(baseline["src/styles.scss"]!).reduce((n, r) => n + r.count, 0);
    expect(total).toBeLessThanOrEqual(CEILING);
  });
});
