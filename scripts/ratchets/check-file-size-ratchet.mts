// File-size ratchet (from the template of the `ratchet` skill). Counts the lines of every source file
// above MAX_LINES and freezes the existing ones in a count baseline (`path` → lines). A new file above
// the limit and a longer baselined file fail; a shorter one fails as stale until `--prune`.
// Deviation from the template: a count baseline, not `path:lines` entries, so a shorter file is a
// lower count that `--prune` and the comparison with the base branch accept.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

const MAX_LINES = 500;
const BASELINE = path.resolve("scripts/ratchets/baselines/file-size.json");
// Where the ratchet skill's baseline.mts is installed in this repository.
const HELPER =
  process.env.RATCHET_BASELINE_HELPER ??
  path.resolve(".agents/skills/ratchet/scripts/baseline.mts");
const SOURCE =
  /\.(?:[cm]?[jt]sx?|py|cs|go|rs|java|kt|swift|rb|php|cpp|cc|c|h|hpp|ps1|psm1|sh|vue|svelte|scss|css)$/;
// Directories and generated/lock files (matched against the path relative to the root) are skipped.
const EXCLUDE = [
  // Other worktrees, installed skills, vendored plugin bundles and the site cache.
  /^(?:\.worktrees|\.agents|\.claude|fixtures|site\/\.vitepress\/cache)\//,
  /(?:^|\/)(?:node_modules|\.git|dist|build|out|coverage|bin|obj|target|vendor|\.next|\.angular)\//,
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock)$/,
  /\.(?:min\.[cm]?js|lock|generated\.\w+|g\.cs|designer\.cs|d\.ts)$/i,
  // Kotlin that every Android build of Tauri writes (gitignored, docs/android.md).
  /^src-tauri\/gen\/android\/app\/src\/main\/java\/dev\/nixe\/app\/generated\//,
];

function lineCount(text: string): number {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

function violations(root = "."): string[] {
  const lines: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = path.posix.join(
        ...path.relative(root, path.join(dir, entry.name)).split(path.sep),
      );
      if (EXCLUDE.some((re) => re.test(entry.isDirectory() ? `${rel}/` : rel))) continue;
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (SOURCE.test(entry.name)) {
        const n = lineCount(readFileSync(path.join(dir, entry.name), "utf8"));
        if (n > MAX_LINES) lines.push(`${rel}\t${n}`);
      }
    }
  };
  walk(root);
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
