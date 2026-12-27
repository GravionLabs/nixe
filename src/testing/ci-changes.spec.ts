import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { ci, filter, type Run } from "../../test/helpers/ci-changes";

/**
 * #1700: the `changes` job of ci.yml decides with its `filter` step which jobs a pull request runs.
 * `pdf-export` is the only job that builds the app on macOS and Windows, so `pdf` must stay `true`
 * for every input of the export and of the platform build; `crate` decides `rust-platform` (#1605).
 * `test/helpers/ci-changes.ts` runs the script; the phone builds are in `ci-changes-phones.spec.ts`.
 */
describe("ci changes filter", () => {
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
