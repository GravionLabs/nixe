// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** #1388: each ratchet of `scripts/ratchets/` as a CLI on a fixture directory. */
const root = resolve(__dirname, "../..");
const helper = join(root, ".agents/skills/ratchet/scripts/baseline.mts");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "nixe-ratchet-"));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

function run(dir: string, name: string, ...flags: string[]) {
  const script = join(root, `scripts/ratchets/check-${name}-ratchet.mts`);
  const r = spawnSync(process.execPath, [script, ...flags], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, RATCHET_BASELINE_HELPER: helper, RATCHET_BASE: "" },
  });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

const baselineOf = (dir: string, name: string): unknown =>
  JSON.parse(readFileSync(join(dir, `scripts/ratchets/baselines/${name}.json`), "utf8"));

// The forms are put together here, so the ratchets do not count this spec.
const disable = (tool: string) => `// ${[tool, "disable"].join("-")}-next-line\n`;
const rust = (attribute: string) => `#[${attribute}(dead_code)]\n`;
const skipped = `${["it", "skip"].join(".")}("x", () => {});\n`;
const wait = `${["set", "Timeout"].join("")}(done);\n`;
const lines = (n: number) => "x\n".repeat(n);

/** `over`: one file the baseline does not allow; `stale`: one entry that no file has. */
const cases = [
  {
    name: "file-size",
    over: { "src/over.ts": lines(501) },
    allowed: { "src/ok.ts": lines(500) },
    found: { "src/over.ts": 501 },
    stale: { "src/gone.ts": 600 },
  },
  {
    name: "skipped-tests",
    over: { "src/over.spec.ts": skipped, "src-tauri/src/over.rs": `#[${"ignore"}]\n` },
    allowed: { "src/ok.spec.ts": 'it("x", () => {});\n' },
    found: { "src/over.spec.ts": 1, "src-tauri/src/over.rs": 1 },
    stale: { "src/gone.spec.ts": 1 },
  },
  {
    name: "lint-suppressions",
    over: {
      "src/over.ts": disable("oxlint"),
      "src/over.html": disable("eslint"),
      "src/over.scss": disable("stylelint"),
      "src-tauri/src/over.rs": `${rust("allow")}${rust("expect")}`,
      "src-tauri/src/cfg.rs": `#[cfg_attr(\n    mobile,\n    ${"expect"}(dead_code)\n)]\n`,
    },
    allowed: {
      "src/testing/lint-probe/probe.ts": disable("oxlint"),
      "e2e/lint/a.probe.ts": disable("oxlint"),
      ".agents/skills/x/y.ts": disable("oxlint"),
    },
    found: {
      "src/over.ts": 1,
      "src/over.html": 1,
      "src/over.scss": 1,
      "src-tauri/src/over.rs": 2,
      "src-tauri/src/cfg.rs": 1,
    },
    stale: { "src/gone.ts": 1 },
  },
  {
    name: "test-waits",
    over: {
      "src/over.spec.ts": `await new Promise((done) => ${wait});\n`,
      "extension/src/over.spec.ts": wait,
    },
    allowed: { "src/code.ts": wait, "extension/node_modules/a.spec.ts": wait },
    found: { "src/over.spec.ts": 1, "extension/src/over.spec.ts": 1 },
    stale: { "src/gone.spec.ts": 1 },
  },
];

describe.each(cases)("ratchet $name", ({ name, over, allowed, found, stale }) => {
  const baseline = (entries: object) => ({
    [`scripts/ratchets/baselines/${name}.json`]: JSON.stringify(entries),
  });

  it("writes today's violations with --init and passes on them", () => {
    const dir = fixture({ ...over, ...allowed });
    expect(run(dir, name, "--init").status).toBe(0);
    expect(baselineOf(dir, name)).toEqual(found);
    expect(run(dir, name).status).toBe(0);
  });

  it("fails on a violation above the baseline", () => {
    const dir = fixture({ ...over, ...allowed, ...baseline({}) });
    const r = run(dir, name);
    expect(r.status).toBe(1);
    for (const file of Object.keys(found)) expect(r.output).toContain(`+ ${file}`);
  });

  it("fails on a stale entry until --prune", () => {
    const dir = fixture({ ...over, ...allowed, ...baseline({ ...found, ...stale }) });
    const r = run(dir, name);
    expect(r.status).toBe(1);
    expect(r.output).toContain("Stale baseline");
    expect(run(dir, name, "--prune").status).toBe(0);
    expect(baselineOf(dir, name)).toEqual(found);
  });
});

describe("ratchet file-size", () => {
  it("lowers the count of a file that got shorter and refuses a longer one", () => {
    const dir = fixture({
      "src/big.ts": lines(600),
      "scripts/ratchets/baselines/file-size.json": '{ "src/big.ts": 700 }',
    });
    expect(run(dir, "file-size", "--prune").status).toBe(0);
    expect(baselineOf(dir, "file-size")).toEqual({ "src/big.ts": 600 });
    writeFileSync(join(dir, "src/big.ts"), lines(601));
    expect(run(dir, "file-size").status).toBe(1);
  });
});
