// Keeps the rules for agents small (#2049): exits 1 when an AGENTS.md (root or nested) or a reference
// file below docs/agents-md-refs/ has more than 8,000 characters, or when no AGENTS.md names a
// reference file. The templates of the product (src-tauri/profiles/, skills/, fixtures/) are left out.
// `node scripts/check-agents-md.mts [folder]`; the folder defaults to this repository.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LIMIT = 8000;
const TEMPLATES = /^(src-tauri\/profiles|skills|fixtures)\//;
const AGENTS = /(^|\/)AGENTS\.md$/;
const REFERENCE = /(^|\/)docs\/agents-md-refs\/.+\.md$/;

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
  const texts = new Map(files.map((f) => [f, readFileSync(resolve(root, f), "utf8")]));
  const agents = files.filter((f) => AGENTS.test(f));
  const problems: string[] = [];
  for (const [file, text] of texts) {
    const length = [...text].length;
    if (length > LIMIT) {
      const fix = AGENTS.test(file)
        ? 'Move what only some tasks need to docs/agents-md-refs/<topic>.md and name that file with "Before changing X, read Y".'
        : "Split it by topic, or remove what the code or a skill already says.";
      problems.push(`${file}: ${length} characters, the limit is ${String(LIMIT)}. ${fix}`);
    }
    if (!REFERENCE.test(file)) continue;
    // An AGENTS.md names a file by its path from the root or from its own folder.
    const named = agents.some((a) => {
      const paths = [file, posix.relative(posix.dirname(a), file)];
      const words: string[] = texts.get(a)!.match(/[\w./-]+\.md/g) ?? [];
      return paths.some((p) => words.includes(p));
    });
    if (!named)
      problems.push(
        `${file}: no AGENTS.md names this file. Add the line "Before changing X, read ${file}" to AGENTS.md, or delete the file.`,
      );
  }
  return problems;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const problems = check(root);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log("AGENTS.md and its reference files are within the limit and named.");
}
