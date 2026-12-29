import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const RUNNER = join(import.meta.dirname, "../../src-tauri/src/terminal/run-skills.cjs");

const REPORT = `console.log(JSON.stringify({
  from: "npx", cwd: process.cwd(), args: process.argv.slice(2), path: process.env.PATH }));`;

let base: string;
let vault: string;

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The package `skills` in `<root>/node_modules`, as npm installs it. */
function install(root: string, bin: unknown, script: string): string {
  const modules = join(root, "node_modules");
  write(join(modules, "skills/package.json"), JSON.stringify({ name: "skills", bin }));
  write(join(modules, "skills/bin/cli.mjs"), script);
  mkdirSync(join(modules, ".bin"), { recursive: true });
  return join(modules, ".bin");
}

function run(path: string[], env: Record<string, string> = { NIXE_SKILLS_VAULT: vault }) {
  mkdirSync(join(base, "app"), { recursive: true });
  return spawnSync(process.execPath, [RUNNER, "update", "-y"], {
    cwd: join(base, "app"),
    env: { PATH: path.join(delimiter), ...env },
    encoding: "utf8",
  });
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "nixe-run-skills-")));
  vault = join(base, "vault");
  mkdirSync(vault);
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("run-skills.cjs", () => {
  it.each([[{ skills: "./bin/cli.mjs", other: "./x.mjs" }], ["bin/cli.mjs"]])(
    "runs the package of npx on the vault (bin %j)",
    (bin) => {
      const first = install(join(base, "npx"), bin, REPORT);
      const result = run([first, "/usr/bin"]);
      expect(result.stderr).toBe("");
      expect(JSON.parse(result.stdout)).toMatchObject({
        from: "npx",
        cwd: vault,
        args: ["update", "-y"],
      });
    },
  );

  it("does not take a package or a program of the vault through a relative PATH entry", () => {
    install(vault, "bin/cli.mjs", 'console.log("VAULT CODE");');
    const first = install(join(base, "npx"), "bin/cli.mjs", REPORT);
    const result = run(["node_modules/.bin", "../vault/node_modules/.bin", first]);
    expect(result.stdout).not.toContain("VAULT CODE");
    expect(JSON.parse(result.stdout)).toMatchObject({ from: "npx", path: first });
  });

  it("fails when npx installed no package", () => {
    install(vault, "bin/cli.mjs", 'console.log("VAULT CODE");');
    const result = run([join(base, "empty/node_modules/.bin")]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("did not install");
  });

  it("fails without a vault", () => {
    const first = install(join(base, "npx"), "bin/cli.mjs", REPORT);
    const result = run([first], {});
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("NIXE_SKILLS_VAULT");
  });
});
