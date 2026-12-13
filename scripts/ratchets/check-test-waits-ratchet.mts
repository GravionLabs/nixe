// Test-wait ratchet (from `check-example-ratchet.mts` of the `ratchet` skill). Counts, per spec under
// `src/` and `extension/`, the real-time waits: `setTimeout(`, `setInterval(` (also inside a
// `new Promise(`) and `new Promise(setTimeout)`. Count baseline (`path` → number): a higher count
// fails; a lower count fails as stale until `--prune`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

const BASELINE = path.resolve("scripts/ratchets/baselines/test-waits.json");
// Where the ratchet skill's baseline.mts is installed in this repository.
const HELPER =
  process.env.RATCHET_BASELINE_HELPER ??
  path.resolve(".agents/skills/ratchet/scripts/baseline.mts");
const ROOTS = ["src", "extension"];
const EXCLUDE = /^(?:node_modules|dist)$/;
const WAIT = /\bset(?:Timeout|Interval)\s*\(|\bnew\s+Promise\s*\(\s*set(?:Timeout|Interval)\b/g;

function violations(): string[] {
  const lines: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!EXCLUDE.test(entry.name)) walk(file);
      } else if (entry.name.endsWith(".spec.ts")) {
        const n = readFileSync(file, "utf8").match(WAIT)?.length ?? 0;
        if (n > 0) lines.push(`${file}\t${n}`);
      }
    }
  };
  for (const root of ROOTS) if (existsSync(root)) walk(root);
  return lines;
}

const flags = process.argv.slice(2); // --init or --prune from the runner
mkdirSync(path.dirname(BASELINE), { recursive: true });
const r = spawnSync(
  process.execPath,
  [HELPER, "--baseline", BASELINE, "--kind", "count", ...flags],
  {
    input: violations().join("\n"),
    encoding: "utf8",
  },
);
process.stdout.write(r.stdout ?? "");
process.stderr.write(r.stderr ?? "");
process.exit(r.status ?? 2);
