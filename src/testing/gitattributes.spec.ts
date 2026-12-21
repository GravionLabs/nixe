import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");

/** Git's answer for one attribute on each path, through git itself (no parse of .gitattributes). */
const attr = (name: string, paths: string[]): Map<string, string> => {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const text = execFileSync("git", ["check-attr", name, "--", ...paths], {
    cwd: root,
    encoding: "utf8",
  });
  for (const line of text.split("\n")) {
    const match = /^(.*): ([^:]+): (.*)$/.exec(line);
    if (match) out.set(match[1], match[3]);
  }
  return out;
};

const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter(Boolean);

/** #1811: `*.png`, `*.pdf` and `*.zip` under these directories are binary fixtures. */
const binaryGroups = [
  { dir: "fixtures/", ext: ".png" },
  { dir: "fixtures/", ext: ".pdf" },
  { dir: "fixtures/", ext: ".zip" },
  { dir: "docs/app-store/", ext: ".png" },
];

describe(".gitattributes", () => {
  it("checks gradlew.bat out with CRLF", () => {
    expect(
      attr("eol", ["src-tauri/gen/android/gradlew.bat"]).get("src-tauri/gen/android/gradlew.bat"),
    ).toBe("crlf");
  });

  it.each(binaryGroups)("marks every tracked $ext under $dir as binary", ({ dir, ext }) => {
    const files = tracked.filter((f) => f.startsWith(dir) && f.endsWith(ext));
    // A group with no tracked file would pass vacuously.
    expect(files.length).toBeGreaterThan(0);
    const unmarked = [...attr("binary", files)]
      .filter(([, value]) => value !== "set")
      .map(([path]) => path);
    expect(unmarked).toEqual([]);
  });
});
