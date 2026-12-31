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

  it("passes a root file of 8,000 characters and a nested one of 2,000", () => {
    const result = run({ "AGENTS.md": "ü".repeat(8000), "sub/AGENTS.md": "a".repeat(2000) });
    expect(result).toEqual({ status: 0, errors: "" });
  });

  it.each([
    ["AGENTS.md", 8000],
    ["sub/AGENTS.md", 2000],
  ])("fails when %s is over its limit of %i characters", (file, limit) => {
    const result = run({ "AGENTS.md": "rule", [file]: "a".repeat(limit + 1) });
    expect(result.status).toBe(1);
    expect(result.errors).toContain(
      `${file}: ${String(limit + 1)} characters, the limit is ${String(limit)}.`,
    );
  });

  it.each(["docs/agents-md-refs/topic.md", "sub/docs/agents-md-refs/topic.txt"])(
    "fails when the reference file %s exists",
    (file) => {
      const result = run({ "AGENTS.md": "rule", [file]: "rule" });
      expect(result.status).toBe(1);
      expect(result.errors).toContain(`${file}: a reference file for agents. Delete it`);
    },
  );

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
