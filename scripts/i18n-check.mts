// Checks the translations of the app (docs/frontend/i18n.md): exits 1 when
//  - a source message has no German text, a German text has no source message, or the placeholders
//    of a message and its German text differ, or
//  - the messages extracted from the code differ from the committed `src/locale/messages.json`.
//
// `node scripts/i18n-check.mts` extracts with `ng extract-i18n` into a temporary directory;
// `--extracted <file>` compares that file instead (no build).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type Messages = Record<string, string>;

const root = resolve(import.meta.dirname, "..");
const SOURCE = resolve(root, "src/locale/messages.json");
const GERMAN = resolve(root, "src/locale/messages.de.json");

/** `{$name}` placeholders and the arguments and bodies of ICU messages (`{VAR_PLURAL,`, `{INTERPOLATION}`). */
export function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\$?[A-Za-z_][A-Za-z0-9_]*(?=[,}])/g)].map((m) => m[0]).sort();
}

/** The messages of a file in the JSON format of `extract-i18n`. */
export function parseMessages(content: string, name: string): Messages {
  const json = JSON.parse(content) as { translations?: unknown };
  const translations = json.translations;
  if (translations === null || typeof translations !== "object" || Array.isArray(translations))
    throw new Error(`${name}: no "translations" object`);
  return translations as Messages;
}

/** The source messages as the committed file has them: `scripts/i18n-trim.mjs` removes the outer whitespace. */
export function trimMessages(messages: Messages): Messages {
  return Object.fromEntries(Object.entries(messages).map(([id, text]) => [id, text.trim()]));
}

/** Problems of the German texts against the source messages. */
export function checkTranslation(source: Messages, german: Messages): string[] {
  const problems: string[] = [];
  for (const [id, text] of Object.entries(source)) {
    const translated = german[id];
    if (translated === undefined || translated.trim() === "") {
      problems.push(`messages.de.json: no German text for "${id}"`);
    } else if (placeholders(text).join() !== placeholders(translated).join()) {
      problems.push(
        `messages.de.json: placeholders of "${id}" differ: source ${placeholders(text).join(" ") || "none"}, German ${placeholders(translated).join(" ") || "none"}`,
      );
    }
  }
  for (const id of Object.keys(german)) {
    if (!(id in source)) problems.push(`messages.de.json: "${id}" has no source message`);
  }
  return problems;
}

/** Problems of the committed source messages against the messages extracted from the code. */
export function checkExtracted(extracted: Messages, committed: Messages): string[] {
  const problems: string[] = [];
  for (const [id, text] of Object.entries(extracted)) {
    if (!(id in committed)) problems.push(`messages.json: "${id}" is in the code, not in the file`);
    else if (committed[id] !== text) {
      problems.push(`messages.json: "${id}" differs: code "${text}", file "${committed[id]}"`);
    }
  }
  for (const id of Object.keys(committed)) {
    if (!(id in extracted)) problems.push(`messages.json: "${id}" is in the file, not in the code`);
  }
  if (problems.length > 0)
    problems.push("run `pnpm i18n:extract` and commit src/locale/messages.json");
  return problems;
}

function extract(): Messages {
  const dir = mkdtempSync(join(tmpdir(), "nixe-i18n-"));
  try {
    const run = spawnSync(
      "pnpm",
      ["exec", "ng", "extract-i18n", "--output-path", dir, "--out-file", "messages.json"],
      { cwd: root, encoding: "utf8", shell: process.platform === "win32" },
    );
    if (run.status !== 0) throw new Error(`ng extract-i18n failed:\n${run.stdout}${run.stderr}`);
    return trimMessages(
      parseMessages(readFileSync(join(dir, "messages.json"), "utf8"), "extracted"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Runs both checks and returns the problems; `extractedFile` replaces the extraction. */
export function check(extractedFile?: string): string[] {
  const source = parseMessages(readFileSync(SOURCE, "utf8"), "messages.json");
  const german = parseMessages(readFileSync(GERMAN, "utf8"), "messages.de.json");
  const extracted =
    extractedFile === undefined
      ? extract()
      : trimMessages(parseMessages(readFileSync(extractedFile, "utf8"), extractedFile));
  return [...checkTranslation(source, german), ...checkExtracted(extracted, source)];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const flag = process.argv.indexOf("--extracted");
  const file = flag === -1 ? undefined : process.argv[flag + 1];
  const problems = check(file);
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    console.error(`i18n check failed: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log("i18n check passed");
}
