// Names the e2e tests that passed only on the retry (#1873, docs/frontend/demo.md "A test that needs
// the retry"). Reads the JSON report of Playwright, lists these tests in the summary of the CI job and
// gives a warning annotation for each one the list of known ones does not have. It never fails the job:
// a slow runner does not block a merge. The list can only shrink (scripts/ratchets/check-e2e-flaky-ratchet.mts).
// Usage: node scripts/report-flaky-e2e.mts [report.json]
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** The report `playwright.config.ts` writes in CI. */
export const REPORT = "test-results/report.json";
/** The known tests, one per line: `#<issue> › <project> › <file> › <title>`. */
export const KNOWN_LIST = "scripts/ratchets/baselines/e2e-flaky.txt";

export interface FlakyTest {
  project: string;
  /** Relative to the repository root, with `/`. */
  file: string;
  line: number;
  /** The titles of the `describe` blocks and of the test. */
  title: string;
}

interface Suite {
  title: string;
  specs?: {
    title: string;
    file: string;
    line: number;
    tests: { projectName: string; status: string }[];
  }[];
  suites?: Suite[];
}

/** What a list entry names a test by. */
export const keyOf = (test: FlakyTest): string => `${test.project} › ${test.file} › ${test.title}`;

/** The tests the report marks as `flaky`: failed first, then passed. Throws on what is no report. */
export function flakyTests(json: string, root: string): FlakyTest[] {
  const report = JSON.parse(json) as { config?: { rootDir?: string }; suites?: Suite[] };
  const testDir = report.config?.rootDir;
  if (!testDir || !Array.isArray(report.suites)) throw new Error("not a report of Playwright");
  const found: FlakyTest[] = [];
  const walk = (suite: Suite, describes: string[]): void => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        if (test.status !== "flaky") continue;
        found.push({
          project: test.projectName,
          file: relative(root, join(testDir, spec.file)).split(sep).join("/"),
          line: spec.line,
          title: [...describes, spec.title].join(" › "),
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, [...describes, child.title]);
  };
  // The outermost suite is the file: its title is not part of the name of a test.
  for (const file of report.suites) walk(file, []);
  return found;
}

/** The entries of the list by test key, with their issue; `invalid` are the lines that name none. */
export function parseKnown(text: string): { known: Map<string, string>; invalid: string[] } {
  const known = new Map<string, string>();
  const invalid: string[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    if (line === "") continue;
    const entry = /^(#\d+) › ([^›]+ › [^›]+ › .+)$/.exec(line);
    if (entry) known.set(entry[2]!, entry[1]!);
    else invalid.push(line);
  }
  return { known, invalid };
}

const markdown = (text: string): string => text.replace(/[\\`*_[\]<>|]/g, "\\$&");
const data = (text: string): string =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const property = (text: string): string => data(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

/** The text for the job summary and the annotation commands of the tests that are not known. */
export function describeFlaky(
  tests: FlakyTest[],
  known: Map<string, string>,
): { summary: string; warnings: string[] } {
  const lines = ["### Tests that passed only on the retry", ""];
  const warnings: string[] = [];
  if (tests.length === 0) lines.push("None.");
  for (const test of tests) {
    const issue = known.get(keyOf(test));
    lines.push(
      `- \`${test.project}\` \`${test.file}\`: ${markdown(test.title)} (${issue ? `known, ${issue}` : "**new**"})`,
    );
    if (issue) continue;
    const message = `[${test.project}] ${test.title} passed only on the retry. See docs/frontend/demo.md, "A test that needs the retry".`;
    warnings.push(
      `::warning file=${property(test.file)},line=${test.line},title=${property("Flaky e2e test")}::${data(message)}`,
    );
  }
  return { summary: `${lines.join("\n")}\n`, warnings };
}

function summarize(text: string): void {
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file) appendFileSync(file, text);
  else process.stdout.write(text);
}

function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function main(path: string): void {
  let tests: FlakyTest[];
  try {
    tests = flakyTests(readFileSync(path, "utf8"), process.cwd());
  } catch (e) {
    // Without a report a flaky test would go unseen again, so this is a warning too.
    const message = `No report of the e2e tests in ${path}: ${(e as Error).message}`;
    console.log(`::warning title=Flaky e2e test::${data(message)}`);
    summarize(`### Tests that passed only on the retry\n\nUnknown. ${markdown(message)}\n`);
    return;
  }
  const { summary, warnings } = describeFlaky(tests, parseKnown(read(KNOWN_LIST)).known);
  summarize(summary);
  for (const warning of warnings) console.log(warning);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main(resolve(process.argv[2] ?? REPORT));
