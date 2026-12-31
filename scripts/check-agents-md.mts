// Keeps the rules for agents small (#2049): exits 1 when the root AGENTS.md has more than 8,000
// characters, a nested one more than 2,000, or when a file below docs/agents-md-refs/ exists.
// The templates of the product (src-tauri/profiles/, skills/, fixtures/) are left out.
// `node scripts/check-agents-md.mts [folder]`; the folder defaults to this repository.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_LIMIT = 8000;
const NESTED_LIMIT = 2000;
const TEMPLATES = /^(src-tauri\/profiles|skills|fixtures)\//;
const AGENTS = /(^|\/)AGENTS\.md$/;
const REFERENCE = /(^|\/)docs\/agents-md-refs\//;

/** The problems of the files below `root`, each with what to do. */
export function check(root: string): string[] {
  // Untracked files count too: a new file is checked before its first commit.
  const listed: string = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const files: string[] = listed
    .split("\0")
    .filter((f) => (AGENTS.test(f) || REFERENCE.test(f)) && !TEMPLATES.test(f))
    // A deleted file stays in the index until the deletion is staged.
    .filter((f) => existsSync(resolve(root, f)));
  const problems: string[] = [];
  for (const file of files) {
    if (REFERENCE.test(file)) {
      problems.push(
        `${file}: a reference file for agents. Delete it: a rule goes into the AGENTS.md of the folder it holds for.`,
      );
      continue;
    }
    const length = [...readFileSync(resolve(root, file), "utf8")].length;
    const limit = file === "AGENTS.md" ? ROOT_LIMIT : NESTED_LIMIT;
    if (length > limit)
      problems.push(
        `${file}: ${length} characters, the limit is ${String(limit)}. Remove what the code, a check or a skill already says.`,
      );
  }
  return problems;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const problems = check(root);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log("Every AGENTS.md is within its limit.");
}
