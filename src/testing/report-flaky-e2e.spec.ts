// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** #1873: the tests that passed only on the retry are named in CI, and the known ones cannot grow. */
const root = resolve(__dirname, "../..");
const script = join(root, "scripts/report-flaky-e2e.mts");
const ratchet = join(root, "scripts/ratchets/check-e2e-flaky-ratchet.mts");
const LIST = "scripts/ratchets/baselines/e2e-flaky.txt";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string> = {}): string {
  // The real path, as `cwd` and Playwright give it: the temp directory of macOS is a symlink.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nixe-flaky-")));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) write(dir, file, content);
  return dir;
}

function write(dir: string, file: string, content: string): void {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content);
}

const test = (projectName: string, status: string) => ({ projectName, status });

/** The shape of the JSON reporter: a suite per file, one per `describe` below it. */
function report(dir: string): string {
  return JSON.stringify({
    // The reporter writes the test directory as an absolute path.
    config: { rootDir: join(dir, "e2e") },
    suites: [
      {
        title: "smoke.e2e.ts",
        specs: [
          {
            title: "starts",
            file: "smoke.e2e.ts",
            line: 3,
            tests: [test("light", "flaky"), test("dark", "expected")],
          },
          { title: "fails", file: "smoke.e2e.ts", line: 9, tests: [test("light", "unexpected")] },
          { title: "skipped", file: "smoke.e2e.ts", line: 12, tests: [test("light", "skipped")] },
        ],
        suites: [
          {
            title: "the reader",
            specs: [
              {
                title: "turns a_page: 100%",
                file: "smoke.e2e.ts",
                line: 20,
                tests: [test("webkit", "flaky")],
              },
            ],
          },
        ],
      },
    ],
  });
}

function run(dir: string) {
  const summary = join(dir, "summary.md");
  const r = spawnSync(process.execPath, [script, "test-results/report.json"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
  });
  return { status: r.status, stdout: r.stdout, summary: readFileSync(summary, "utf8") };
}

function flaky(list = ""): ReturnType<typeof run> {
  const dir = fixture({ [LIST]: list });
  write(dir, "test-results/report.json", report(dir));
  return run(dir);
}

const warnings = (stdout: string) => stdout.split("\n").filter((l) => l.startsWith("::warning"));

describe("scripts/report-flaky-e2e", () => {
  it("lists only the tests that passed on the retry, with project and file, and warns", () => {
    const r = flaky();
    expect(r.status).toBe(0);
    expect(r.summary.split("\n").filter((l) => l.startsWith("- "))).toEqual([
      "- `light` `e2e/smoke.e2e.ts`: starts (**new**)",
      "- `webkit` `e2e/smoke.e2e.ts`: the reader › turns a\\_page: 100% (**new**)",
    ]);
    expect(warnings(r.stdout)).toEqual([
      expect.stringMatching(
        /^::warning file=e2e\/smoke\.e2e\.ts,line=3,title=Flaky e2e test::\[light\] starts passed/,
      ),
      expect.stringContaining("[webkit] the reader › turns a_page: 100%25 passed"),
    ]);
  });

  it("gives no warning for a known test, but still lists it with its issue", () => {
    const r = flaky("#12 › light › e2e/smoke.e2e.ts › starts\n");
    expect(r.status).toBe(0);
    expect(r.summary).toContain("`light` `e2e/smoke.e2e.ts`: starts (known, #12)");
    expect(warnings(r.stdout)).toEqual([expect.stringContaining("[webkit]")]);
  });

  it("knows a test in its project only", () => {
    const r = flaky("#12 › dark › e2e/smoke.e2e.ts › starts\n");
    expect(warnings(r.stdout)).toHaveLength(2);
  });

  it("says so when no test needed the retry", () => {
    const dir = fixture();
    write(
      dir,
      "test-results/report.json",
      JSON.stringify({ config: { rootDir: join(dir, "e2e") }, suites: [] }),
    );
    const r = run(dir);
    expect(r.summary).toContain("None.");
    expect(warnings(r.stdout)).toEqual([]);
  });

  it.each([
    ["is missing", undefined],
    ["is cut off", '{"config":'],
    ["is no report", "{}"],
  ])("warns and does not fail when the report %s", (_name, content) => {
    const dir = fixture(content === undefined ? {} : { "test-results/report.json": content });
    const r = run(dir);
    expect(r.status).toBe(0);
    expect(warnings(r.stdout)).toHaveLength(1);
    expect(r.summary).toContain("Unknown.");
  });

  it("reads the report that Playwright writes in CI, after a failed run as well", () => {
    const config = readFileSync("playwright.config.ts", "utf8");
    expect(config).toContain('["json", { outputFile: "test-results/report.json" }]');
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toMatch(
      /id: e2e\n +run: pnpm e2e [^\n]*\n[^-]*- name: [^\n]*\n +if: \$\{\{ !cancelled\(\) && steps\.e2e\.outcome != 'skipped' \}\}\n +run: node scripts\/report-flaky-e2e\.mts\n/,
    );
  });
});

describe("ratchet e2e-flaky", () => {
  const entry = "#12 › light › e2e/smoke.e2e.ts › starts\n";

  function check(dir: string, base = "") {
    const r = spawnSync(process.execPath, [ratchet], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        RATCHET_BASELINE_HELPER: join(root, ".agents/skills/ratchet/scripts/baseline.mts"),
        RATCHET_BASE: base,
      },
    });
    return { status: r.status, output: `${r.stdout}${r.stderr}` };
  }

  function repository(list: string): string {
    const dir = fixture({ [LIST]: list });
    const git = (...args: string[]) =>
      expect(
        spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir })
          .status,
      ).toBe(0);
    git("init", "-b", "main");
    git("add", ".");
    git("-c", "commit.gpgsign=false", "commit", "-m", "base");
    return dir;
  }

  it("refuses an entry the base branch does not have", () => {
    const dir = repository("");
    write(dir, LIST, entry);
    const r = check(dir, "main");
    expect(r.status).toBe(1);
    expect(r.output).toContain("Baseline grew");
  });

  it("accepts a removed entry", () => {
    const dir = repository(entry);
    write(dir, LIST, "");
    expect(check(dir, "main").status).toBe(0);
  });

  it("refuses an entry without an issue", () => {
    const r = check(fixture({ [LIST]: "light › e2e/smoke.e2e.ts › starts\n" }));
    expect(r.status).toBe(1);
    expect(r.output).toContain("#<issue>");
  });
});
