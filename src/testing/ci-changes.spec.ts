import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * #1700: the `changes` job of ci.yml decides with its `filter` step which jobs a pull request runs.
 * `pdf-export` is the only job that builds the app on macOS and Windows, so `pdf` must stay `true`
 * for every input of the export and of the platform build; `crate` decides `rust-platform` (#1605). The script runs here as CI runs it, with a
 * stub `gh` that answers the file list of the pull request and the content of a file at the head.
 */
describe("ci changes filter", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const script = (() => {
    const step = /^ {6}- id: filter\n(?: {8}.*\n|\n)*/m.exec(ci)![0];
    const run = /^ {8}run: \|\n((?: {10}.*\n|\n)*)/m.exec(step)![1];
    return run.replace(/^ {10}/gm, "");
  })();

  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  interface Run {
    event?: string;
    /** The lines the files API answers (`filename` and `previous_filename`); `null`: `gh` fails. */
    files: string[] | null;
    /** Files at the head commit; any other path is not found. */
    head?: Record<string, string>;
  }

  const filter = ({ event = "pull_request", files, head = {} }: Run): Record<string, string> => {
    const dir = mkdtempSync(join(tmpdir(), "nixe-ci-changes-"));
    dirs.push(dir);
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(dir, "files"), files ? `${files.join("\n")}\n` : "");
    for (const [path, content] of Object.entries(head)) {
      mkdirSync(dirname(join(dir, "head", path)), { recursive: true });
      writeFileSync(join(dir, "head", path), content);
    }
    const gh = [
      "#!/usr/bin/env bash",
      'for a in "$@"; do',
      '  case "$a" in',
      `    repos/*/pulls/*/files) ${files ? `cat '${dir}/files'; exit 0` : "echo 'HTTP 502' >&2; exit 1"} ;;`,
      '    repos/*/contents/*) p="${a#repos/*/contents/}"; p="${p%%\\?ref=*}"',
      `      [ "\${a##*?ref=}" = head-sha ] && [ -f '${dir}/head/'"$p" ] && exec cat '${dir}/head/'"$p"`,
      "      echo 'HTTP 404: Not Found' >&2; exit 1 ;;",
      "  esac",
      "done",
      'echo "unexpected gh call: $*" >&2; exit 2',
    ].join("\n");
    writeFileSync(join(bin, "gh"), gh);
    chmodSync(join(bin, "gh"), 0o755);
    writeFileSync(join(dir, "filter.sh"), script);
    const output = join(dir, "output");
    writeFileSync(output, "");
    execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(dir, "filter.sh")], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env["PATH"]}`,
        EVENT: event,
        REPO: "GravionLabs/nixe",
        PR: "1700",
        HEAD_SHA: "head-sha",
        GH_TOKEN: "token",
        GITHUB_OUTPUT: output,
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    return Object.fromEntries(
      readFileSync(output, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split("=") as [string, string]),
    );
  };
  const pdf = (run: Run): string => filter(run)["pdf"]!;

  const noCfg = "pub fn sync() -> Result<(), String> {\n    Ok(())\n}\n";

  it.each([
    [
      "#1689 (release workflow and docs)",
      [
        ".github/workflows/release.yml",
        "docs/releasing.md",
        "site/download.md",
        "src-tauri/tests/release_workflow.rs",
      ],
    ],
    [
      "#1686 (changelog)",
      ["CHANGELOG.md", "cliff.toml", "docs/releasing.md", "src-tauri/tests/changelog.rs"],
    ],
    [
      "#1694 (git sync)",
      [
        "src-tauri/src/gitsync.rs",
        "src-tauri/src/gitsync/checkout.rs",
        "src-tauri/src/gitsync/tests/checkout.rs",
        "src-tauri/src/gitsync/tests.rs",
        "docs/vault-git.md",
      ],
    ],
  ])("skips the export for the files of %s", (_, files) => {
    const head = {
      "src-tauri/src/gitsync.rs": noCfg,
      "src-tauri/src/gitsync/checkout.rs": noCfg,
    };
    expect(filter({ files, head })).toEqual({
      native: "true",
      frontend: "false",
      pdf: "false",
      crate: "true",
    });
  });

  it.each([
    "src-tauri/src/epub.rs",
    "src-tauri/tests/changelog.rs",
    "src-tauri/Cargo.lock",
    ".cargo/config.toml",
    "rust-toolchain.toml",
    ".github/workflows/ci.yml",
  ])("runs the crate tests on macOS and Windows for %s", (file) => {
    expect(filter({ files: [file, "docs/README.md"] })["crate"]).toBe("true");
  });

  it("skips the crate tests on macOS and Windows without a change of the crate", () => {
    const files = ["src/app/app.ts", "docs/src-tauri/notes.md", ".github/workflows/release.yml"];
    expect(filter({ files })["crate"]).toBe("false");
  });

  it("runs clippy and the tests on macOS and Windows, required by the ci job", () => {
    const job = /^ {2}rust-platform:\n(?: {3,}.*\n|\n| {2}#.*\n)*/m.exec(ci)![0];
    expect(job).toContain("    if: needs.changes.outputs.crate == 'true'\n");
    expect(job).toContain("        platform: [macos-latest, windows-latest]\n");
    expect(job).toContain("--all-targets --locked -- -D warnings\n");
    expect(job).toContain(
      "cargo test --manifest-path src-tauri/Cargo.toml --locked --no-fail-fast\n",
    );
    expect(ci).toContain("      crate: ${{ steps.filter.outputs.crate }}\n");
  });

  it.each([
    "src-tauri/src/pdf_print.rs",
    "src-tauri/Cargo.lock",
    "src/app/core/markdown/markdown.service.ts",
    "src/app/core/markdown/render/callouts.ts",
    "src-tauri/src/links/render.rs",
    "src-tauri/tauri.conf.json",
    ".github/workflows/ci.yml",
    "scripts/pdf-export-e2e.mjs",
    "src/styles.scss",
    "tsconfig.app.json",
  ])("runs the export for %s", (file) => {
    expect(pdf({ files: [file, "docs/README.md"] })).toBe("true");
  });

  it("runs the export for a non-test .rs file whose head content has a platform cfg", () => {
    const file = "src-tauri/src/credentials.rs";
    const head = { [file]: "pub fn store() {}\n\n#[cfg(windows)]\nmod wincred;\n" };
    expect(pdf({ files: [file], head })).toBe("true");
  });

  it.each([
    'if cfg!(target_os = "macos") {',
    '#[cfg(not(any(\n    target_os = "android",\n    target_os = "ios"\n)))]\nfn f() {}',
    "#[cfg_attr(mobile, tauri::mobile_entry_point)]\npub fn run() {}",
    "#[cfg(desktop)]\nuse tauri::menu::Menu;",
    "#[cfg(unix)]\nuse std::os::unix::fs::PermissionsExt;",
  ])("recognizes the platform cfg of %j", (content) => {
    const file = "src-tauri/src/vault/import.rs";
    expect(pdf({ files: [file], head: { [file]: content } })).toBe("true");
  });

  it("ignores a platform cfg in a test file of the crate", () => {
    const head = {
      "src-tauri/src/gitsync/tests/unix.rs": "#[cfg(unix)]\nfn t() {}\n",
      "src-tauri/src/scripts/tests.rs": "#[cfg(windows)]\nfn t() {}\n",
    };
    expect(pdf({ files: Object.keys(head), head })).toBe("false");
  });

  it("ignores a non-platform cfg and a call of slice::windows", () => {
    const file = "src-tauri/src/epub.rs";
    const head = { [file]: "let n = bytes.windows(4).count();\n#[cfg(test)]\nmod tests {\n}\n" };
    expect(pdf({ files: [file], head })).toBe("false");
  });

  it("runs the export for a renamed file whose previous name is an export file", () => {
    const head = { "src-tauri/src/print.rs": noCfg };
    expect(pdf({ files: ["src-tauri/src/print.rs", "src-tauri/src/pdf_print.rs"], head })).toBe(
      "true",
    );
  });

  it("runs the export when a changed .rs file cannot be read at the head", () => {
    expect(pdf({ files: ["src-tauri/src/gone.rs"] })).toBe("true");
  });

  it("runs everything when gh fails", () => {
    expect(filter({ files: null })).toEqual({
      native: "true",
      frontend: "true",
      pdf: "true",
      crate: "true",
    });
  });

  it("runs everything on a push", () => {
    expect(filter({ event: "push", files: ["docs/README.md"] })).toEqual({
      native: "true",
      frontend: "true",
      pdf: "true",
      crate: "true",
    });
  });

  it("keeps skipping rust and the export for a skills-only pull request", () => {
    const files = ["skills/vault/SKILL.md", "test/skills/vault.test.ts", "docs/skills/vault.md"];
    expect(filter({ files })).toEqual({
      native: "false",
      frontend: "false",
      pdf: "false",
      crate: "false",
    });
    const job = /^ {2}pdf-export:\n(?: {3,}.*\n|\n| {2}#.*\n)*/m.exec(ci)![0];
    expect(job).toContain(
      "    if: needs.changes.outputs.native == 'true' && needs.changes.outputs.pdf == 'true'\n",
    );
    expect(ci).toContain("      pdf: ${{ steps.filter.outputs.pdf }}\n");
    const gate = /^ {2}ci:\n(?: {3,}.*\n|\n| {2}#.*\n)*/m.exec(ci)![0];
    expect(gate).toContain("needs: [changes, frontend, e2e, rust, rust-platform, pdf-export]");
    expect(gate).toContain("success|skipped) ;;");
  });

  it("lists every core folder the export imports", () => {
    const imported = ["export.service.ts", "export-core.ts"].flatMap((name) =>
      [
        ...readFileSync(`src/app/core/export/${name}`, "utf8").matchAll(
          /from\s+["']\.\.\/([^/"']+)\//g,
        ),
      ].map((m) => m[1]!),
    );
    expect(imported).toContain("markdown");
    for (const dir of new Set(imported))
      expect(pdf({ files: [`src/app/core/${dir}/any.ts`] }), dir).toBe("true");
  });
});
