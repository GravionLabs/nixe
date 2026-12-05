import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const script = resolve(root, "scripts/i18n-check.mts");

type Messages = Record<string, string>;
interface Check {
  placeholders: (text: string) => string[];
  checkTranslation: (source: Messages, german: Messages) => string[];
  checkExtracted: (extracted: Messages, committed: Messages) => string[];
  trimMessages: (messages: Messages) => Messages;
}

async function load(): Promise<Check> {
  return (await import(/* @vite-ignore */ pathToFileURL(script).href)) as Check;
}

describe("scripts/i18n-check", () => {
  it("finds a source message without a German text, and a German text without a source message", async () => {
    const { checkTranslation } = await load();
    const problems = checkTranslation(
      { "a.one": "One", "a.two": "Two" },
      { "a.one": "Eins", "a.old": "Alt" },
    );
    expect(problems).toEqual([
      'messages.de.json: no German text for "a.two"',
      'messages.de.json: "a.old" has no source message',
    ]);
  });

  it("treats an empty German text as missing", async () => {
    const { checkTranslation } = await load();
    expect(checkTranslation({ "a.one": "One" }, { "a.one": " " })).toHaveLength(1);
  });

  it("finds differing placeholders, also in ICU messages", async () => {
    const { checkTranslation, placeholders } = await load();
    expect(placeholders("{VAR_PLURAL, plural, =1 {1 note} other {{INTERPOLATION} notes}}")).toEqual(
      ["{INTERPOLATION", "{VAR_PLURAL"],
    );
    const source = {
      "a.one": "Saved {$path}",
      "a.two": "{VAR_PLURAL, plural, =1 {1 a} other {{INTERPOLATION} a}}",
    };
    expect(
      checkTranslation(source, {
        "a.one": "Gespeichert {$pfad}",
        "a.two": "{VAR_PLURAL, plural, =1 {1 a} other {x}}",
      }),
    ).toHaveLength(2);
    expect(
      checkTranslation(source, {
        "a.one": "{$path} gespeichert",
        "a.two": "{VAR_PLURAL, plural, =1 {1 b} other {{INTERPOLATION} b}}",
      }),
    ).toEqual([]);
  });

  it("finds extracted messages that differ from the committed file", async () => {
    const { checkExtracted, trimMessages } = await load();
    expect(checkExtracted({ "a.one": "One" }, { "a.one": "One" })).toEqual([]);
    const problems = checkExtracted(
      { "a.one": "One", "a.new": "New" },
      { "a.one": "Uno", "a.gone": "Gone" },
    );
    expect(problems.join("\n")).toContain('"a.new" is in the code, not in the file');
    expect(problems.join("\n")).toContain('"a.one" differs');
    expect(problems.join("\n")).toContain('"a.gone" is in the file, not in the code');
    expect(trimMessages({ "a.one": " One\n" })).toEqual({ "a.one": "One" });
  });

  it("exits 0 for the committed messages and 1 when they differ from the extracted ones", () => {
    const dir = mkdtempSync(join(tmpdir(), "nixe-i18n-spec-"));
    try {
      const committed = resolve(root, "src/locale/messages.json");
      const run = (file: string) =>
        spawnSync(process.execPath, [script, "--extracted", file], { cwd: root, encoding: "utf8" });
      expect(run(committed).status).toBe(0);
      const changed = JSON.parse(readFileSync(committed, "utf8")) as { translations: Messages };
      changed.translations["spec.extra"] = "Extra";
      const file = join(dir, "messages.json");
      writeFileSync(file, JSON.stringify(changed));
      const result = run(file);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('"spec.extra" is in the code, not in the file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
