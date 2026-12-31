// The accessibility scan of the e2e run (#1390): axe on a rendered screen, and the comparison with the
// baseline `a11y-baseline.json` of the violations that already exist. The baseline is keyed by screen
// and rule id and can only shrink: a new key fails, a key that no longer occurs fails as stale.
// The contrast of the borders and fills of controls, which axe does not measure, is checked by Helix
// (#2213) against its own baseline `contrast-baseline.json`.
import { measureControlContrast } from "@gravionlabs/helix-lint/contrast";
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

/** The controls that stay below 3:1, per control: why, and how often each screen shows it per theme. */
export type ContrastBaseline = Record<
  string,
  { reason: string; found: Record<string, [light: number, dark: number]> }
>;

/** A control Helix reports: its baseline key and what to say about it. */
export interface FaintControl {
  key: string;
  detail: string;
}

/**
 * The last step of the selector without positions and generated numbers, so that it survives a change
 * around the control.
 */
const controlKey = (selector: string): string => {
  const last = selector
    .split(" > ")
    .at(-1)!
    .replace(/:nth-of-type\(\d+\)/g, "");
  return last.startsWith("#") ? last.replace(/\d+/g, "N") : last;
};

/**
 * The controls of the page whose border or background has less than 3:1 (WCAG 1.4.11), by the check of
 * Helix. A control it cannot measure has not passed and is reported too. The page is measured at rest:
 * without transitions and without the pointer over a control.
 */
export async function scanControls(page: Page): Promise<FaintControl[]> {
  await page.mouse.move(0, 0);
  await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important }",
  });
  const { failed, notMeasured } = await page.evaluate(measureControlContrast);
  return [
    ...failed.map((c) => ({
      key: controlKey(c.selector),
      detail: `${c.ratio}:1, ${c.color} on ${c.surface}: ${c.selector}`,
    })),
    ...notMeasured.map((c) => ({
      key: `not measured: ${controlKey(c.selector)}`,
      detail: `${c.reason}: ${c.selector}`,
    })),
  ];
}

/** What differs between the faint controls of a screen in one theme and the baseline; empty when they agree. */
export function compareControls(
  screen: string,
  theme: "light" | "dark",
  controls: FaintControl[],
  baseline: ContrastBaseline,
): string[] {
  const index = theme === "light" ? 0 : 1;
  const keys = new Set([...controls.map((c) => c.key), ...Object.keys(baseline)]);
  return [...keys].flatMap((key) => {
    const found = controls.filter((c) => c.key === key);
    const listed = baseline[key]?.found[screen]?.[index] ?? 0;
    const where = `"${key}" on "${screen}" (${theme}): ${found.length} found, ${listed} listed`;
    if (found.length > listed) {
      return [`new faint control ${where}: ${found.map((c) => c.detail).join("; ")}`];
    }
    return found.length < listed ? [`stale entry in e2e/contrast-baseline.json: ${where}`] : [];
  });
}
