import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #1701: a pull request whose changed files all lie in the skip set of ci.yml (`tests_skip` minus
 * `tests_keep` of the `changes` job) runs no vitest and no build. A spec that reads such a file would
 * merge red, so every repository path a spec, a test or a test helper names must lie outside that set.
 */
const ci = readFileSync(".github/workflows/ci.yml", "utf8");

/** The value of a shell variable that the filter step builds with `name='…'` and `name+='…'`. */
const shellVar = (name: string): RegExp => {
  const parts = [...ci.matchAll(new RegExp(`^ +${name}\\+?='([^']*)'$`, "gm"))].map((m) => m[1]!);
  expect(parts.length, name).toBeGreaterThan(0);
  return new RegExp(parts.join(""));
};
const skip = shellVar("tests_skip");
const keep = shellVar("tests_keep");

/** Whether an edit of the file alone lets the frontend job skip its tests. */
const skipped = (path: string): boolean =>
  skip.test(`modified ${path}`) && !keep.test(`modified ${path}`);

/** Comments that begin a line: they name paths for the reader, the code does not read them. */
const withoutComments = (code: string): string =>
  code.replace(/^\s*\/\*[\s\S]*?\*\//gm, "").replace(/^\s*\/\/.*$/gm, "");

/** The repository paths below the guarded folders that a source names (`../` prefixes dropped). */
const namedPaths = (code: string): string[] => [
  ...new Set(
    [
      ...withoutComments(code).matchAll(
        /(?<![\w./-])(?:\.\.\/)*((?:src-tauri|docs|site|scripts\/ratchets)\/[\w.@/-]*)/g,
      ),
    ].map((m) => m[1].replace(/[./]+$/, "")),
  ),
];

/** The files below a folder, as repository paths. */
const filesBelow = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((file) => posix.join(dir, file.replaceAll("\\", "/")))
    .filter((file) => statSync(file).isFile());

/** The named paths that exist and lie in the skip set; a folder when a file below it does. */
const skippedReads = (code: string): string[] =>
  namedPaths(code).filter((path) => {
    if (!existsSync(path)) return false;
    return statSync(path).isDirectory() ? filesBelow(path).some(skipped) : skipped(path);
  });

/** Sources whose repository paths are data, not files they read; with the reason. */
const DATA_ONLY: Record<string, string> = {
  "src/testing/ci-changes.spec.ts": "the changed files it hands to the filter of ci.yml",
  "src/testing/ci-changes-phones.spec.ts": "the changed files it hands to the filter of ci.yml",
  "src/testing/ci-test-inputs.spec.ts": "this guard",
  "src/testing/mobile-workflow-paths.spec.ts":
    "the changed files it matches with the paths filters",
};

/** Single paths that a spec names but does not read from the repository; with the reason. */
const ALLOWED: Record<string, string> = {
  "src/testing/site-workflow-paths.spec.ts: site":
    "the prefix of the paths it leaves out; its input, site/tests/, is in tests_keep",
  "src/testing/docs-map.spec.ts: docs":
    "reads every doc below docs/; an edited doc is skipped by decision of 2026-12-20 (#1701), an added, removed or renamed one runs",
  "src/app/i18n-adr-doc.spec.ts: docs/adr": "checks only that the linked ADRs exist",
  "src/app/core/i18n/message-ids.spec.ts: docs/frontend/i18n.md": "the title of a test",
  "src/testing/bundle-metadata.spec.ts: src-tauri":
    "the installer files of tauri.conf.json, below src-tauri/windows/",
  "src/testing/check-changed.spec.ts: src-tauri": "the title of a test on a fixture repository",
  "src/testing/check-changed.spec.ts: docs/backend/tauri-commands.md":
    "written into a fixture repository",
  "src/testing/check-changed.spec.ts: docs/vault-git.md": "written into a fixture repository",
  "src/testing/ratchets.spec.ts: scripts/ratchets/baselines": "a fixture below a temp directory",
  "src/testing/ratchets.spec.ts: scripts/ratchets/baselines/file-size.json":
    "a fixture below a temp directory",
  "src/testing/i18n-unmarked-ratchet.spec.ts: scripts/ratchets/baselines/i18n-unmarked.json":
    "a fixture below a temp directory",
  "src/testing/report-flaky-e2e.spec.ts: scripts/ratchets/baselines/e2e-flaky.txt":
    "a fixture below a temp directory",
};

/** The specs and tests vitest runs (`pnpm test` with the extension) and the helpers they import. */
const sources = (): string[] =>
  ["src", "test", "extension"]
    .flatMap((dir) => filesBelow(dir))
    .filter((file) => !file.includes("/node_modules/"))
    .filter(
      (file) =>
        /^src\/.*\.spec\.ts$/.test(file) ||
        /^src\/testing\/.*\.ts$/.test(file) ||
        /^test\/.*\.m?ts$/.test(file) ||
        /^extension\/.*\.spec\.ts$/.test(file) ||
        /^extension\/scripts\/.*\.ts$/.test(file),
    );

describe("inputs of the tests outside the skip set of ci.yml", () => {
  it("finds the paths a source names, also behind ../ and in template literals", () => {
    const code = [
      "/** Reads `docs/comment.md`. */",
      "  // and docs/line-comment.md",
      'const a = readFileSync(resolve(root, "docs/theming.md"), "utf8");',
      'const b = new URL("../../src-tauri/src/native_host.rs", import.meta.url);',
      "const c = join(dir, `scripts/ratchets/baselines/${name}.json`);",
      'const d = "site/package.json"; const e = "other/docs/x.md"; const f = "src/app/x.ts";',
      'const g = "../docs/up.md"; const h = "....//docs/odd.md";',
    ].join("\n");
    expect(namedPaths(code)).toEqual([
      "docs/theming.md",
      "src-tauri/src/native_host.rs",
      "scripts/ratchets/baselines",
      "site/package.json",
      "docs/up.md",
    ]);
  });

  it("reads the skip set of the filter step", () => {
    expect(skipped("docs/vault-git.md")).toBe(true);
    expect(skipped("src-tauri/src/gitsync.rs")).toBe(true);
    expect(skipped("src-tauri/tests/it/changelog.rs")).toBe(true);
    expect(skipped("scripts/ratchets/baselines/file-size.json")).toBe(true);
    expect(skipped("site/download.md")).toBe(true);
    expect(skipped("docs/README.md")).toBe(false);
    expect(skipped("src-tauri/src/command_error.rs")).toBe(false);
    expect(skipped("src-tauri/tests/fixtures/x.md")).toBe(false);
    expect(skipped("src/app/app.ts")).toBe(false);
  });

  it("reports a named file or folder in the skip set and nothing else", () => {
    const code = [
      'readFileSync("src-tauri/src/gitsync.rs");',
      'readdirSync("src-tauri/tests");',
      'readFileSync("src-tauri/src/lib.rs");',
      'readFileSync("docs/not-there.md");',
      'readdirSync("src-tauri/profiles");',
    ].join("\n");
    expect(skippedReads(code)).toEqual(["src-tauri/src/gitsync.rs", "src-tauri/tests"]);
  });

  it("finds no spec, test or helper that names a file of the skip set", () => {
    const files = sources();
    expect(files).toContain("src/app/core/i18n/command-error.spec.ts");
    expect(files).toContain("extension/scripts/build.spec.ts");
    expect(files).toContain("test/app-store/texts.test.ts");
    const found = files
      .filter((file) => !(file in DATA_ONLY))
      .flatMap((file) => skippedReads(readFileSync(file, "utf8")).map((path) => `${file}: ${path}`))
      .filter((entry) => !(entry in ALLOWED));
    expect(found, "a spec reads a file that lets CI skip the tests: add it to tests_keep").toEqual(
      [],
    );
  });

  it("lists no exception that no longer applies", () => {
    const stale = Object.keys(ALLOWED).filter((entry) => {
      const [file, path] = entry.split(": ") as [string, string];
      return !existsSync(file) || !skippedReads(readFileSync(file, "utf8")).includes(path);
    });
    expect(stale).toEqual([]);
    expect(Object.keys(DATA_ONLY).filter((file) => !existsSync(file))).toEqual([]);
  });
});
