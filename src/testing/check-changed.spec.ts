// @vitest-environment node
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** #1385: the gate `check:changed` and its Rust check as CLIs on fixture repositories. */
const root = resolve(__dirname, "../..");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(repo: string, file: string, content: string): void {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), content);
}

function git(repo: string, ...args: string[]): void {
  const r = spawnSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: repo, encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(r.stderr);
}

/** A committed repository with the two scripts of the gate. */
function repository(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "nixe-gate-"));
  dirs.push(repo);
  for (const [file, content] of Object.entries(files)) write(repo, file, content);
  mkdirSync(join(repo, "scripts"), { recursive: true });
  for (const script of ["check-changed.mts", "check-rust-changed.mts"])
    copyFileSync(join(root, "scripts", script), join(repo, "scripts", script));
  git(repo, "init", "--quiet", "--initial-branch=main");
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "--message=base");
  return repo;
}

function run(repo: string, script: string, env: Record<string, string> = {}) {
  const r = spawnSync("node", [`scripts/${script}`, "--base=HEAD"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

const app: Record<string, string> = {
  ".gitignore": "node_modules\n",
  "package.json": JSON.stringify({
    type: "module",
    devDependencies: { oxfmt: "1", oxlint: "1", typescript: "6", vitest: "4" },
  }),
  ".oxfmtrc.json": "{}\n",
  ".oxlintrc.json": '{ "categories": { "correctness": "error" } }\n',
  "tsconfig.app.json": JSON.stringify({
    compilerOptions: { strict: true, composite: true, module: "preserve", target: "ES2022" },
    include: ["src/**/*.ts"],
    exclude: ["src/**/*.spec.ts"],
  }),
  "src/value.ts": "export const value: number = 1;\n",
  "src/value.spec.ts": [
    'import { expect, it } from "vitest";',
    'import { value } from "./value";',
    "",
    'it("is one", () => {',
    "  expect(value).toBe(1);",
    "});",
    "",
  ].join("\n"),
};

/** The app fixture with the tools of this repository installed. */
function appRepository(): string {
  const repo = repository(app);
  symlinkSync(join(root, "node_modules"), join(repo, "node_modules"), "junction");
  return repo;
}

describe("scripts/check-changed", () => {
  it("passes a clean change with one line", () => {
    const repo = appRepository();
    write(repo, "src/value.ts", "// The number one.\nexport const value: number = 1;\n");
    expect(run(repo, "check-changed.mts")).toEqual({
      status: 0,
      output: "check:changed: ok (1 changed file)\n",
    });
  }, 60_000);

  it.each([
    ["format", "export const value: number    = 1;\n"],
    ["lint", "export const value: number = 1;\ndebugger;\n"],
    ["typecheck", "export const value: number = String(1);\n"],
    ["tests", "export const value: number = 2;\n"],
  ])(
    "fails the %s step on such an error of a changed file",
    (step, content) => {
      const repo = appRepository();
      write(repo, "src/value.ts", content);
      const { status, output } = run(repo, "check-changed.mts");
      expect(status).toBe(1);
      expect(output).toContain(`check:changed failed: ${step}`);
    },
    60_000,
  );

  it("leaves a changed lint probe out, as `pnpm lint` does", () => {
    const probes = [
      "src/testing/lint-probe/probe.component.ts",
      "src/testing/lint-probe/probe.scss",
      "e2e/lint/wait-for-timeout.probe.ts",
    ];
    // The lint configs of this repository with the files they load.
    const configs = [
      ".oxlintrc.json",
      "stylelint.config.mjs",
      "scripts/lint/helix-allow.json",
      "src/testing/lint/plugin.mjs",
      "e2e/lint/plugin.mjs",
    ];
    const read = (file: string) => readFileSync(join(root, file), "utf8");
    const repo = repository({
      ...app,
      "package.json": JSON.stringify({
        type: "module",
        devDependencies: { oxlint: "1", stylelint: "18" },
      }),
      "tsconfig.app.json": JSON.stringify({
        compilerOptions: { module: "preserve", target: "ES2022" },
        include: ["src/**/*.ts"],
        exclude: ["src/**/*.spec.ts", "src/testing/lint-probe/**"],
      }),
      ...Object.fromEntries(configs.map((file) => [file, read(file)])),
    });
    symlinkSync(join(root, "node_modules"), join(repo, "node_modules"), "junction");
    for (const probe of probes) write(repo, probe, read(probe));
    const { status, output } = run(repo, "check-changed.mts");
    expect(output).toContain("check:changed: ok (3 changed files)");
    expect(status).toBe(0);
  }, 60_000);

  // #1864: `vitest related` does not know a template or a stylesheet.
  it.each(["html", "css"])(
    "runs the spec of a component for its changed .%s file",
    (extension) => {
      const repo = appRepository();
      const file = `src/probe.component.${extension}`;
      write(
        repo,
        "src/probe.component.spec.ts",
        'import { expect, it } from "vitest";\n\nit("is red", () => expect(1).toBe(2));\n',
      );
      write(repo, "stylelint.config.mjs", "export default { rules: {} };\n");
      git(repo, "add", "--all");
      git(repo, "commit", "--quiet", "--message=spec");
      write(repo, file, "");
      const { status, output } = run(repo, "check-changed.mts");
      expect(output).toContain("check:changed failed: tests");
      expect(status).toBe(1);
    },
    60_000,
  );

  it("runs no test for a template without a spec or for a document", () => {
    const repo = appRepository();
    write(repo, "src/bare.component.html", "<p></p>\n");
    write(repo, "notes.md", "# Notes\n");
    expect(run(repo, "check-changed.mts")).toEqual({
      status: 0,
      output: "check:changed: ok (2 changed files)\n",
    });
  }, 60_000);

  it("fails without node_modules and names the missing tool", () => {
    const repo = repository(app);
    write(repo, "src/value.ts", "export const value: number = 3;\n");
    const { status, output } = run(repo, "check-changed.mts");
    expect(status).toBe(1);
    expect(output).toContain("oxfmt is named by this repository but is not in node_modules/.bin");
  });
});

// The stand-in for cargo is a shell script.
describe.skipIf(process.platform === "win32")("scripts/check-rust-changed", () => {
  const crate = { "src-tauri/src/lib.rs": "", "src/value.ts": "" };

  /** A `cargo` on the PATH that records its arguments and fails the subcommand `FAIL`. */
  function fakeCargo(repo: string, fail = "") {
    const bin = mkdtempSync(join(tmpdir(), "nixe-cargo-"));
    dirs.push(bin);
    const log = join(bin, "log");
    write(
      bin,
      "cargo",
      `#!/bin/sh\necho "$*" >> "${log}"\n[ "$1" != "$FAIL" ] || { echo "boom $1"; exit 101; }\n`,
    );
    chmodSync(join(bin, "cargo"), 0o755);
    const result = run(repo, "check-rust-changed.mts", {
      PATH: `${bin}${delimiter}${process.env["PATH"]}`,
      FAIL: fail,
    });
    const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    return { ...result, calls };
  }

  it("runs nothing for a frontend-only change", () => {
    const repo = repository(crate);
    write(repo, "src/value.ts", "export {};\n");
    expect(fakeCargo(repo)).toEqual({ status: 0, output: "", calls: [] });
  });

  // #1864
  it.each([
    "src/app/core/export/export-core.ts",
    "src/app/features/links/links-base.json",
    "docs/backend/tauri-commands.md",
    "docs/vault-git.md",
    "schemas/vault-profile.schema.json",
    "schemas/vault-config.schema.json",
    "skills/vault/vault-setup/assets/standard-roles.json",
  ])("runs for a changed %s, which the crate embeds", (file) => {
    const repo = repository(crate);
    write(repo, file, "changed\n");
    expect(fakeCargo(repo).calls).toHaveLength(3);
  });

  it("runs nothing for another document", () => {
    const repo = repository(crate);
    write(repo, "docs/other.md", "# Other\n");
    write(repo, "docs/vault-git.md.bak", "");
    expect(fakeCargo(repo).calls).toEqual([]);
  });

  it("lists the same embedded files as ci.yml", () => {
    const read = (file: string) => readFileSync(join(root, file), "utf8");
    const ci = [...read(".github/workflows/ci.yml").matchAll(/crate_embeds\+?='([^']+)'/g)];
    const declaration = /const CRATE_EMBEDS =([^;]+);/.exec(read("scripts/check-rust-changed.mts"));
    const gate = [...(declaration?.[1] ?? "").matchAll(/String\.raw`([^`]+)`/g)];
    expect(ci.length).toBeGreaterThan(0);
    expect(gate.map((m) => m[1]).join("")).toBe(ci.map((m) => m[1]).join(""));
  });

  it("runs format, Clippy and the tests for a changed file under src-tauri/", () => {
    const repo = repository(crate);
    write(repo, "src-tauri/src/lib.rs", "// changed\n");
    expect(fakeCargo(repo)).toEqual({
      status: 0,
      output: "",
      calls: [
        "fmt --manifest-path src-tauri/Cargo.toml --check",
        "clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings",
        "test --manifest-path src-tauri/Cargo.toml",
      ],
    });
  });

  it("runs cargo deny when there is a deny.toml, also for a new untracked file", () => {
    const repo = repository(crate);
    write(repo, "src-tauri/deny.toml", "");
    expect(fakeCargo(repo).calls).toContain("deny --manifest-path src-tauri/Cargo.toml check");
  });

  it("runs for a deleted file", () => {
    const repo = repository(crate);
    rmSync(join(repo, "src-tauri/src/lib.rs"));
    expect(fakeCargo(repo).calls).toHaveLength(3);
  });

  it("prints the failed step only, runs the later ones and exits 1", () => {
    const repo = repository(crate);
    write(repo, "src-tauri/src/lib.rs", "// changed\n");
    const { status, output, calls } = fakeCargo(repo, "clippy");
    expect(status).toBe(1);
    expect(output).toBe("=== cargo clippy: FAILED ===\nboom clippy\n");
    expect(calls).toHaveLength(3);
  });
});
