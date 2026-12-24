// The accessibility scan of the e2e run (#1390): axe on a rendered screen, and the comparison with the
// baseline `a11y-baseline.json` of the violations that already exist. The baseline is keyed by screen
// and rule id and can only shrink: a new key fails, a key that no longer occurs fails as stale.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

const TAGS = ["wcag2a", "wcag2aa", "wcag21aa"];
const FAILING_IMPACTS = new Set(["serious", "critical"]);

/** The rule ids per screen name. */
export type Baseline = Record<string, string[]>;

export interface Violation {
  rule: string;
  /** What axe says and the selectors of the elements, for the failure message. */
  detail: string;
}

/**
 * The serious and critical violations of the page as it is now, one per rule: of all rules of `TAGS`,
 * or of the given `rules` only.
 */
export async function scan(page: Page, rules?: string[]): Promise<Violation[]> {
  const axe = new AxeBuilder({ page });
  const { violations } = await (rules ? axe.withRules(rules) : axe.withTags(TAGS)).analyze();
  return violations
    .filter((v) => FAILING_IMPACTS.has(v.impact ?? ""))
    .map((v) => ({
      rule: v.id,
      detail: `${v.help} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    }));
}

/** What differs between the violations of a screen and its baseline; empty when they agree. */
export function compareWithBaseline(
  screen: string,
  violations: Violation[],
  baseline: Baseline,
): string[] {
  const known = baseline[screen] ?? [];
  const found = new Set(violations.map((v) => v.rule));
  const added = violations
    .filter((v) => !known.includes(v.rule))
    .map((v) => `new violation on "${screen}": ${v.rule}: ${v.detail}`);
  const stale = known
    .filter((rule) => !found.has(rule))
    .map(
      (rule) =>
        `stale entry in e2e/a11y-baseline.json: "${screen}": ${rule} no longer occurs, remove it`,
    );
  return [...added, ...stale];
}
