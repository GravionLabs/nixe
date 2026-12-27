import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * #2049: the `checks` job of ci.yml runs `pnpm check:agents-md` for every pull request. The script
 * runs here as CI runs it, on a repository of its own.
 */
describe("check of the size of AGENTS.md", () => {
  const script = resolve("scripts/check-agents-md.mts");
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const run = (files: Record<string, string>): { status: number | null; errors: string } => {
    const root = mkdtempSync(join(tmpdir(), "nixe-agents-md-"));
    dirs.push(root);
    execFileSync("git", ["init", "--quiet", root]);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    const result = spawnSync("node", [script, root], { encoding: "utf8" });
    return { status: result.status, errors: result.stderr };
  };

  const ref = "docs/agents-md-refs/topic.md";
  const named = `Before changing X, read \`${ref}\`.\n`;

  it("passes files at the limit that are named, from the root or from their folder", () => {
    const result = run({
      "AGENTS.md": named.padEnd(8000, "a"),
      [ref]: "ü".repeat(8000),
      [`sub/${ref}`]: "rule",
      "sub/AGENTS.md": named,
    });
    expect(result).toEqual({ status: 0, errors: "" });
  });

  it.each(["AGENTS.md", "sub/AGENTS.md", ref])("fails when %s is over the limit", (file) => {
    const result = run({ "AGENTS.md": named, [ref]: "rule", [file]: named.padEnd(8001, "a") });
    expect(result.status).toBe(1);
    expect(result.errors).toContain(`${file}: 8001 characters, the limit is 8000.`);
    expect(result.errors).toContain(file === ref ? "Split it by topic" : "Move what only some");
  });

  it("fails when AGENTS.md does not name a reference file", () => {
    const result = run({
      "AGENTS.md": "Read `old-docs/agents-md-refs/topic.md` before X.\n",
      [ref]: "rule",
    });
    expect(result.status).toBe(1);
    expect(result.errors).toContain(`${ref}: no AGENTS.md names this file.`);
    expect(result.errors).toContain(`"Before changing X, read ${ref}"`);
  });

  it("leaves the templates of the product out", () => {
    const long = "a".repeat(8001);
    const result = run({
      "src-tauri/profiles/p/AGENTS.md": long,
      "skills/s/AGENTS.md": long,
      "fixtures/f/AGENTS.md": long,
    });
    expect(result.status).toBe(0);
  });

  it("runs in the checks job of every pull request and in the gate", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const checks = /^ {2}checks:\n(?:(?: {4}.*)?\n)*/m.exec(ci)![0];
    expect(checks).toContain("- run: pnpm check:agents-md\n");
    expect(readFileSync(".agents/config.json", "utf8")).toContain("pnpm check:agents-md");
  });
});
