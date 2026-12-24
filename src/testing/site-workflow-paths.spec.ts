import { globSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { triggers } from "../../test/helpers/workflow-paths";

/**
 * #1871: the tests of the site run on a pull request only when the path filter of pages.yml matches, so it
 * must hold every file outside site/ that they read.
 */
const paths = (
  parse(readFileSync(".github/workflows/pages.yml", "utf8")) as {
    on: { pull_request: { paths: string[] } };
  }
).on.pull_request.paths;

const tests = globSync("site/tests/**/*.ts").map((file) => [file, readFileSync(file, "utf8")]);

/**
 * The repository files outside site/ that a source of site/tests/ names as one literal with `../`, from
 * site/ or from site/tests/. A `${…}` stands for any name, a folder for every file below it.
 */
const outsideReads = (code: string): string[] =>
  [...code.matchAll(/["'`]((?:\.\.\/)+[^"'`\n]*)["'`]/g)]
    .flatMap((literal) => {
      const path = literal[1]!.replace(/\$\{[^}]*\}/g, "*");
      return ["site", "site/tests"].flatMap((base) => globSync(posix.join(base, path)));
    })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => !/^(site(\/|$)|\.\.?(\/|$))/.test(path))
    .flatMap((path) =>
      statSync(path).isDirectory()
        ? globSync(`${path}/**/*`)
            .map((file) => file.replaceAll("\\", "/"))
            .filter((file) => statSync(file).isFile())
        : [path],
    );

const reads = [...new Set(tests.flatMap(([, code]) => outsideReads(code!)))].sort((a, b) =>
  a.localeCompare(b),
);

describe("path filter of .github/workflows/pages.yml", () => {
  it("collects the files outside site/ that the tests of the site read", () => {
    expect(reads).toEqual(
      expect.arrayContaining([
        "docs/app-store/en-US/privacy_policy_url.txt",
        "docs/app-store/en-US/support_url.txt",
        "skills/vault/vault-setup/SKILL.md",
        "src-tauri/gen/android/app/src/main/AndroidManifest.xml",
        "src-tauri/gen/apple/nixe_iOS/PrivacyInfo.xcprivacy",
      ]),
    );
    expect(reads.filter((file) => file.startsWith("site/"))).toEqual([]);
  });

  it("runs for every one of them", () => {
    expect(reads.filter((file) => !triggers(paths, file))).toEqual([]);
  });

  // The collector sees one literal only: `join(site, "..", "docs")` would escape it.
  it.each(tests)("%s writes a path out of site/ as one literal", (_file, code) => {
    expect(code).not.toMatch(/\bsite\s*,\s*["'`]\.\.\/?["'`]/);
  });
});
