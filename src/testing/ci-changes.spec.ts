import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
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
    /**
     * The changed files as `<status> <path>`, the old name of a rename as `previous <path>`; a bare path
     * is an edited file (`modified`). `null`: `gh` fails.
     */
    files: string[] | null;
    /** Files at the head commit; any other path is not found. */
    head?: Record<string, string>;
    /** The diffs of the changed files, as the API of a pull request shows them. */
    patches?: { filename: string; changes: number; patch?: string }[];
  }

  const filter = ({
    event = "pull_request",
    files,
    head = {},
    patches = [],
  }: Run): Record<string, string> => {
    const dir = mkdtempSync(join(tmpdir(), "nixe-ci-changes-"));
    dirs.push(dir);
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const lines = files?.map((line) =>
      /^(added|modified|changed|removed|renamed|copied|previous) /.test(line)
        ? line
        : `modified ${line}`,
    );
    writeFileSync(join(dir, "files"), lines ? `${lines.join("\n")}\n` : "");
    for (const [path, content] of Object.entries(head)) {
      mkdirSync(dirname(join(dir, "head", path)), { recursive: true });
      writeFileSync(join(dir, "head", path), content);
    }
    writeFileSync(join(dir, "patches"), JSON.stringify(patches));
    const gh = [
      "#!/usr/bin/env bash",
      // The diffs (#2052) go through the jq filter of the workflow, the last argument.
      `if [[ "$*" == *.patch* ]]; then ${files ? "" : "exit 1; "}exec jq -r "\${@: -1}" '${dir}/patches'; fi`,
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
        "src-tauri/tests/it/release_workflow.rs",
      ],
    ],
    [
      "#1686 (changelog)",
      ["CHANGELOG.md", "cliff.toml", "docs/releasing.md", "src-tauri/tests/it/changelog.rs"],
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
    expect(filter({ files, head })).toMatchObject({
      native: "true",
      frontend: "false",
      pdf: "false",
      crate: "true",
    });
  });

  describe("tests output (#1701): the tests and builds of the frontend job", () => {
    const tests = (run: Run): string => filter(run)["tests"]!;

    it.each([
      [
        "#1694 (git sync)",
        [
          "docs/vault-git.md",
          "src-tauri/src/gitsync.rs",
          "added src-tauri/src/gitsync/checkout.rs",
          "src-tauri/src/gitsync/tests.rs",
          "added src-tauri/src/gitsync/tests/fast_forward.rs",
        ],
      ],
      [
        "#1696 (vault lock, file-size baseline)",
        [
          "docs/vault-git.md",
          "scripts/ratchets/baselines/file-size.json",
          "src-tauri/src/commands/main_thread.rs",
          "src-tauri/src/git/lock.rs",
          "src-tauri/src/mcp_write/branch.rs",
          "added src-tauri/src/mcp_write/branch/tests.rs",
          "src-tauri/src/review.rs",
          "added src-tauri/src/review/state.rs",
          "src-tauri/src/review/tests.rs",
          "added src-tauri/src/review/tests/vault_lock.rs",
          "src-tauri/src/scripts/trigger.rs",
          "added src-tauri/src/scripts/trigger/run.rs",
          "src-tauri/src/scripts/trigger/tests.rs",
          "added src-tauri/src/scripts/trigger/tests/vault_lock.rs",
        ],
      ],
      ["site and crate tests", ["removed site/download.md", "src-tauri/tests/it/changelog.rs"]],
    ])("skips them for the files of %s", (_, files) => {
      expect(tests({ files })).toBe("false");
    });

    it.each([
      [
        "#1689 (release.yml, read by a spec)",
        [
          ".github/workflows/release.yml",
          "docs/releasing.md",
          "site/download.md",
          "src-tauri/tests/it/release_workflow.rs",
        ],
      ],
      [
        "#1695 (git sync and the frontend)",
        [
          "docs/backend/tauri-commands.md",
          "docs/vault-git.md",
          "scripts/ratchets/baselines/file-size.json",
          "src-tauri/src/command_error.rs",
          "src-tauri/src/gitsync.rs",
          "src/app/core/i18n/command-error.ts",
          "src/locale/messages.json",
        ],
      ],
      ["the error codes read by command-error.spec.ts", ["src-tauri/src/command_error.rs"]],
      ["the reason codes read by script-reason.spec.ts", ["src-tauri/src/scripts/reason.rs"]],
      ["a skill script", ["skills/x/scripts/y.ps1"]],
      ["ci.yml", [".github/workflows/ci.yml"]],
      ["an added doc (docs-map.spec.ts reads the names)", ["added docs/new.md"]],
      ["a removed doc", ["removed docs/old.md"]],
      ["a renamed doc", ["renamed docs/new.md", "previous docs/old.md"]],
      ["a doc renamed into docs/", ["renamed docs/x.md", "previous notes/x.md"]],
      ["the docs map", ["docs/README.md"]],
      ["a doc a spec reads", ["docs/theming.md"]],
      ["the app-store texts", ["docs/app-store/en-US/description.txt"]],
      ["the site package read by bundle-metadata.spec.ts", ["site/package.json"]],
      ["the site workspace file read by renovate-schedule.spec.ts", ["site/pnpm-workspace.yaml"]],
      ["a site test read by site-workflow-paths.spec.ts", ["added site/tests/new.test.ts"]],
      ["the native host read by the extension build", ["src-tauri/src/native_host.rs"]],
      ["a crate test fixture", ["src-tauri/tests/fixtures/mind/x.md"]],
      ["the crate manifest", ["src-tauri/Cargo.toml"]],
      ["a ratchet script", ["scripts/ratchets/check-file-size-ratchet.mts"]],
    ])("runs them for %s", (_, files) => {
      expect(tests({ files })).toBe("true");
    });

    it("runs them when gh fails", () => {
      expect(tests({ files: null })).toBe("true");
    });

    it("runs them on a push and a manual run", () => {
      expect(tests({ event: "push", files: ["docs/vault-git.md"] })).toBe("true");
      expect(tests({ event: "workflow_dispatch", files: ["docs/vault-git.md"] })).toBe("true");
    });
  });

  it.each([
    "src-tauri/src/epub.rs",
    "src-tauri/tests/it/changelog.rs",
    "src-tauri/Cargo.lock",
    ".cargo/config.toml",
    "rust-toolchain.toml",
    ".github/workflows/ci.yml",
  ])("runs the crate tests on macOS and Windows for %s", (file) => {
    expect(filter({ files: [file, "docs/README.md"] })["crate"]).toBe("true");
  });

  it.each([
    "src/app/core/export/export-core.ts",
    "src/app/features/links/links-base.json",
    "docs/backend/tauri-commands.md",
    "docs/vault-git.md",
    "schemas/vault-profile.schema.json",
    "schemas/vault-config.schema.json",
    "skills/vault/vault-setup/assets/standard-roles.json",
  ])("runs the crate tests for %s, a file the crate embeds", (file) => {
    expect(filter({ files: [file, "docs/README.md"] })["crate"]).toBe("true");
  });

  it("runs the crate tests for every file outside src-tauri/ that the crate embeds", () => {
    const embedded = new Set<string>();
    const scan = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "target" && entry.name !== "node_modules") scan(path);
        } else if (entry.name.endsWith(".rs")) {
          const source = readFileSync(path, "utf8");
          for (const m of source.matchAll(/include_(?:str|bytes)!\(\s*"([^"]+)"/g)) {
            const target = relative(".", resolve(dirname(path), m[1]))
              .split(sep)
              .join("/");
            if (!target.startsWith("src-tauri/")) embedded.add(target);
          }
        }
      }
    };
    scan("src-tauri");
    expect(embedded.size).toBeGreaterThanOrEqual(6);
    for (const file of embedded) {
      expect(filter({ files: [file, "docs/README.md"] })["crate"], file).toBe("true");
    }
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
    const files = ["renamed src-tauri/src/print.rs", "previous src-tauri/src/pdf_print.rs"];
    expect(pdf({ files, head })).toBe("true");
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
      tests: "true",
      start: "true",
      ios: "true",
      android: "true",
    });
  });

  it("runs everything on a push", () => {
    expect(filter({ event: "push", files: ["docs/README.md"] })).toEqual({
      native: "true",
      frontend: "true",
      pdf: "true",
      crate: "true",
      tests: "true",
      start: "true",
      // ios.yml and android.yml have a push trigger of their own.
      ios: "false",
      android: "false",
    });
  });

  it("keeps skipping rust and the export for a skills-only pull request", () => {
    const files = ["skills/vault/SKILL.md", "test/skills/vault.test.ts", "docs/skills/vault.md"];
    expect(filter({ files })).toEqual({
      native: "false",
      frontend: "false",
      pdf: "false",
      crate: "false",
      tests: "true",
      start: "false",
      ios: "false",
      android: "false",
    });
    const job = /^ {2}pdf-export:\n(?: {3,}.*\n|\n| {2}#.*\n)*/m.exec(ci)![0];
    expect(job).toContain(
      "    if: needs.changes.outputs.native == 'true' && needs.changes.outputs.pdf == 'true'\n",
    );
    expect(ci).toContain("      pdf: ${{ steps.filter.outputs.pdf }}\n");
    const gate = /^ {2}ci:\n(?: {3,}.*\n|\n| {2}#.*\n)*/m.exec(ci)![0];
    expect(gate).toContain(
      "needs: [changes, checks, frontend, e2e, rust, rust-platform, pdf-export, start-check]",
    );
    expect(gate).toContain("success|skipped) ;;");
  });

  describe("start output (#1950): the start check of the built app", () => {
    const start = (file: string): string => filter({ files: [file, "docs/README.md"] })["start"]!;

    it.each([
      "src/app/app.ts",
      "src/styles.scss",
      "src-tauri/src/epub.rs",
      "src-tauri/Cargo.lock",
      "src-tauri/tauri.conf.json",
      "pnpm-lock.yaml",
      "package.json",
      "angular.json",
      "tsconfig.app.json",
      "rust-toolchain.toml",
      ".cargo/config.toml",
      "patches/x.patch",
      "docs/vault-git.md",
      "fixtures/vault/Index.md",
      "scripts/start-check-e2e.mjs",
      ".github/workflows/ci.yml",
      ".github/actions/pnpm-cache/action.yml",
    ])("runs it for %s", (file) => {
      expect(start(file)).toBe("true");
    });

    it.each([
      "docs/releasing.md",
      "site/download.md",
      "e2e/smoke.e2e.ts",
      "fixtures/other/x.md",
      "scripts/pdf-export-e2e.mjs",
      ".github/workflows/release.yml",
    ])("skips it for %s", (file) => {
      expect(start(file)).toBe("false");
    });

    it("runs the job only for that output, required by the ci job", () => {
      const job = /^ {2}start-check:\n(?: {3,}.*\n|\n| {2}#.*\n)*/m.exec(ci)![0];
      expect(job).toContain("    if: needs.changes.outputs.start == 'true'\n");
      expect(ci).toContain("      start: ${{ steps.filter.outputs.start }}\n");
    });
  });

  describe("ios and android outputs (#2052): the phone builds of a pull request", () => {
    const phones = (run: Run): string => {
      const { ios, android } = filter(run);
      return [ios === "true" && "ios", android === "true" && "android"].filter(Boolean).join(" ");
    };
    const diff = (filename: string, patch?: string, changes = 2): string =>
      phones({ files: [filename], patches: [{ filename, changes, patch }] });

    it.each([
      ["src-tauri/gen/apple/project.yml", "ios"],
      ["scripts/ios/export.sh", "ios"],
      ["src-tauri/tauri.ios.conf.json", "ios"],
      [".github/workflows/ios.yml", "ios"],
      ["src-tauri/gen/android/app/build.gradle.kts", "android"],
      ["scripts/android/build-with-retry.mts", "android"],
      ["scripts/android/maven-mirror.init.gradle.kts", "android"],
      ["src-tauri/tauri.android.conf.json", "android"],
      [".github/workflows/android.yml", "android"],
      ["src-tauri/src/gitsync.rs", ""],
      ["src-tauri/tauri.conf.json", ""],
      ["package.json", ""],
      ["pnpm-lock.yaml", ""],
      ["src-tauri/Cargo.lock", ""],
      ["src/app/app.ts", ""],
    ])("runs for %s: %s", (file, expected) => {
      expect(phones({ files: [file, "docs/README.md"] })).toBe(expected);
    });

    const at = (condition: string): string =>
      `@@ -1,3 +1,3 @@ fn a() {\n ${condition}\n-    old();\n+    new();`;
    it.each([
      ["#[cfg(mobile)]", "ios android"],
      ["#[cfg_attr(mobile, tauri::mobile_entry_point)]", "ios android"],
      ["if cfg!(mobile) {", "ios android"],
      ['#[cfg(target_os = "ios")]', "ios"],
      ['#[cfg(any(target_os = "macos", target_os = "ios"))]', "ios"],
      ['#[cfg(not(any(windows, target_os = "android")))]', "android"],
      ["#[cfg(desktop)]", ""],
      ["#[cfg(windows)]", ""],
      ["let mobile = call(mobile);", ""],
    ])("reads the condition beside the changed lines: %s runs %s", (condition, expected) => {
      expect(diff("src-tauri/src/lib.rs", at(condition))).toBe(expected);
    });

    it("reads the dependencies of a phone in Cargo.toml", () => {
      const patch = at("[target.'cfg(target_os = \"android\")'.dependencies]");
      expect(diff("src-tauri/Cargo.toml", patch)).toBe("android");
      expect(diff("src-tauri/Cargo.toml", at("[dependencies]"))).toBe("");
    });

    it("leaves out test code, and counts a diff that is too long to show", () => {
      expect(diff("src-tauri/src/credentials/tests.rs", at("#[cfg(mobile)]"))).toBe("");
      expect(diff("src-tauri/tests/it/a.rs", at("#[cfg(mobile)]"))).toBe("");
      expect(diff("src-tauri/src/lib.rs", undefined, 9000)).toBe("ios android");
      // A file that only moved.
      expect(diff("src-tauri/src/lib.rs", undefined, 0)).toBe("");
    });

    it.each(["ios", "android"])("calls %s.yml for its output, not required by ci", (phone) => {
      const job = new RegExp(`^ {2}${phone}:\\n(?: {3,}.*\\n)*`, "m").exec(ci)![0];
      expect(job).toContain(`    if: needs.changes.outputs.${phone} == 'true'\n`);
      expect(job).toContain(`    uses: ./.github/workflows/${phone}.yml\n`);
      expect(ci).toContain(`      ${phone}: \${{ steps.filter.outputs.${phone} }}\n`);
    });
  });

  describe("checks and frontend (#1701)", () => {
    const job = (id: string): string =>
      new RegExp(`^ {2}${id}:\\n(?: {3,}.*\\n|\\n| {2}#.*\\n)*`, "m").exec(ci)![0];
    const runs = (id: string): string[] =>
      [...job(id).matchAll(/^ {6}- run: (.+)$/gm)].map((m) => m[1]!);

    it("runs every command of the former frontend job in exactly one of the two jobs", () => {
      const former = [
        "pnpm install --frozen-lockfile",
        "pnpm format:check",
        "pnpm lint",
        "pnpm test",
        "pnpm check:temp-dirs",
        "node .agents/skills/ratchet/scripts/run-ratchets.mts",
        "pnpm i18n:check",
        "pnpm build",
        "pnpm --filter nixe-extension build",
      ];
      const checks = runs("checks");
      const frontend = runs("frontend");
      // Both install; every other command runs once.
      const shared = ["pnpm install --frozen-lockfile"];
      expect(checks.filter((c) => frontend.includes(c))).toEqual(shared);
      expect(new Set([...checks, ...frontend])).toEqual(new Set(former));
      expect(frontend).toEqual([
        ...shared,
        "pnpm test",
        "pnpm build",
        "pnpm --filter nixe-extension build",
      ]);
    });

    it("runs the checks on every pull request, also one that changes only src-tauri", () => {
      const checks = job("checks");
      expect(checks).toMatch(/^ {4}if: github\.head_ref != 'release\/next'\n/m);
      expect(checks).not.toContain("needs:");
      expect(checks).not.toContain("needs.changes");
      // The ratchet runner compares the baselines with the merge base.
      expect(checks).toContain("          fetch-depth: 0\n");
    });

    it("runs the tests and the builds only for the tests output", () => {
      const frontend = job("frontend");
      expect(frontend).toContain("    needs: changes\n");
      expect(frontend).toContain(
        "    if: github.head_ref != 'release/next'\n      && needs.changes.outputs.tests == 'true'\n",
      );
      expect(ci).toContain("      tests: ${{ steps.filter.outputs.tests }}\n");
    });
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
