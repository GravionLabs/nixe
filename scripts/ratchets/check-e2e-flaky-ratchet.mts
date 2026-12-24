// Known-flaky ratchet (#1873): the e2e tests that may pass only on the retry without a warning, one per
// line as `#<issue> › <project> › <file> › <title>`. Only the CI run knows which test is flaky, so the
// current violations are the entries themselves: the helper compares the list with the base branch and
// refuses a new one. An entry goes when its test is fixed. Every line must name its issue.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { KNOWN_LIST, parseKnown } from "../report-flaky-e2e.mts";

const BASELINE = path.resolve(KNOWN_LIST);
// Where the ratchet skill's baseline.mts is installed in this repository.
const HELPER =
  process.env.RATCHET_BASELINE_HELPER ??
  path.resolve(".agents/skills/ratchet/scripts/baseline.mts");

const text = existsSync(BASELINE) ? readFileSync(BASELINE, "utf8") : "";
const { invalid } = parseKnown(text);
if (invalid.length) {
  console.error(
    `Entries of ${KNOWN_LIST} that are not "#<issue> › <project> › <file> › <title>":\n  ${invalid.join("\n  ")}`,
  );
  process.exit(1);
}

const flags = process.argv.slice(2); // --init or --prune from the runner
const r = spawnSync(
  process.execPath,
  [HELPER, "--baseline", BASELINE, "--kind", "entry", ...flags],
  {
    input: text,
    encoding: "utf8",
  },
);
process.stdout.write(r.stdout ?? "");
process.stderr.write(r.stderr ?? "");
process.exit(r.status ?? 2);
