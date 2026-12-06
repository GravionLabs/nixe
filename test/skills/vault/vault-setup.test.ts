import { describe, expect, it, beforeAll, afterAll } from "vitest";
import * as cp from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PwshWorker } from "../../helpers/pwsh-worker";

const root = path.resolve(__dirname, "../../..");
const dir = path.join(root, "skills/vault/vault-setup");
const script = path.join(dir, "scripts/Invoke-VaultSetup.ps1");
const START = "<!-- vault-core:start -->";
const END = "<!-- vault-core:end -->";


describe("vault-setup (#925)", () => {
  let worker: PwshWorker;
  let tmp: string;
  let n = 0;
  const vault = (files: Record<string, string> = {}) => {
    const v = path.join(tmp, `v${n++}`);
    fs.mkdirSync(v, { recursive: true });
    for (const [f, c] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(v, f)), { recursive: true });
      fs.writeFileSync(path.join(v, f), c);
    }
    return v;
  };
  const run = (v: string, ...args: string[]) =>
    worker.run([...args, "-Vault", v, "-SkipInstall"], { cwd: tmp });
  const cfg = (v: string) =>
    JSON.parse(fs.readFileSync(path.join(v, ".nixe/config.json"), "utf-8"));
  const claude = (v: string) => fs.readFileSync(path.join(v, "CLAUDE.md"), "utf-8");
  const lines = (log: string) => (fs.existsSync(log) ? fs.readFileSync(log, "utf-8").trim().split("\n") : []);
  const withPath = (bin: string) => {
    const env: NodeJS.ProcessEnv = { ...process.env, NIXE_USAGE: "", NIXE_FAIL: "" };
    const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
    env[key] = `${bin}${path.delimiter}${env[key]}`;
    return env;
  };
  // A stub of nixe on the PATH: `export --help` prints the usage with the line `nixe version` and exits 2 (NIXE_USAGE replaces it), `version` prints NIXE_VERSION (1.26.0), `vault profiles --json` three profiles,
  // `vault setup <p> [--language l] --vault v` logs its arguments, writes the file `<v>/setup-<p>` and prints a report (NIXE_FAIL: exit 3).
  // A stub of npx beside it logs its arguments.
  const stubs = () => {
    const bin = path.join(tmp, `bin${n++}`);
    const log = path.join(bin, "nixe.log");
    const npxLog = path.join(bin, "npx.log");
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, "nixe.ps1"),
      [
        `Add-Content -LiteralPath '${log}' -Value ($args -join ' ')`,
        `if ($args[0] -eq 'export' -and $args[1] -eq '--help') {`,
        `  if ($env:NIXE_USAGE) { Write-Output $env:NIXE_USAGE } else { Write-Output 'usage: nixe <path>|-'; Write-Output '       nixe version [--json]'; Write-Output '       nixe vault setup <profile> [--language <code>] [--vault <dir>]' }`,
        `  exit 2`,
        `}`,
        `if ($args[0] -eq 'version') { Write-Output $(if ($env:NIXE_VERSION) { $env:NIXE_VERSION } else { '1.26.0' }); exit 0 }`,
        `if ($args[0] -ne 'vault' -or $env:NIXE_OLD) { Write-Error 'unknown subcommand: the app would start' -ErrorAction Continue; Set-Content -LiteralPath '${log}.app' -Value 'started'; exit 99 }`,
        `if ($args[1] -eq 'profiles') {`,
        `  if ($env:NIXE_PROFILES_FAIL) { Write-Error 'nixe: broken' -ErrorAction Continue; exit 1 }`,
        `  Write-Output '[{"id":"para","skills":["vault-setup","vault-inbox"]},{"id":"school","skills":["vault-setup","school-exam"]}]'`,
        `  exit 0`,
        `}`,
        `if ($args[1] -eq 'setup') {`,
        `  if ($env:NIXE_FAIL) { Write-Error 'nixe: refused' -ErrorAction Continue; exit 3 }`,
        `  $v = $args[$args.IndexOf('--vault') + 1]`,
        `  Set-Content -LiteralPath (Join-Path $v ('setup-' + $args[2])) -Value 'x'`,
        `  Write-Output ('profile ' + $args[2] + ' (language en)'); Write-Output 'created  Inbox'`,
        `  exit 0`,
        `}`,
        `exit 2`,
        ``,
      ].join("\n"),
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(bin, "npx.ps1"),
      `Add-Content -LiteralPath '${npxLog}' -Value ($args -join ' ')\nexit 0\n`,
      { mode: 0o755 },
    );
    return { bin, log, npxLog, env: withPath(bin) };
  };

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-setup-"));
    worker = new PwshWorker(script);
  });
  afterAll(() => {
    worker.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("SKILL.md documents the commands", () => {
    const s = fs.readFileSync(path.join(dir, "SKILL.md"), "utf-8");
    expect(s).toMatch(/^---\nname: vault-setup\n/);
    expect(s.trimEnd().split("\n").length).toBeLessThanOrEqual(100);
    for (const k of [
      "npx skills add",
      "npx skills check",
      "role -List",
      "role -Remove",
      "No commit",
    ])
      expect(s).toContain(k);
  });

  it("core block holds the role rule", () => {
    const c = fs.readFileSync(path.join(dir, "assets/core/CLAUDE-core.md"), "utf-8");
    expect(c).toContain("file notes only into a folder with a role");
  });

  it("the skill's core block is the core's block (#1145)", () => {
    // the core (src-tauri, compiled into the app) is the source; the skill ships its own copy
    const skillCopy = fs.readFileSync(path.join(dir, "assets/core/CLAUDE-core.md"), "utf-8");
    const coreSource = fs.readFileSync(path.join(root, "src-tauri/profiles/_core/AGENTS-core.md"), "utf-8");
    expect(skillCopy).toBe(coreSource);
  });

  it("the rules-file line names no file (#1145)", () => {
    const c = fs.readFileSync(path.join(dir, "assets/core/CLAUDE-core.md"), "utf-8");
    expect(c).toContain("The rules file (`AGENTS.md`, or `CLAUDE.md` in a vault that has not moved its rules) is read by every agent.");
    expect(c).not.toContain("This file, `AGENTS.md`");
  });

  describe("setup calls nixe (#1087)", () => {
    const setup = (v: string, env: NodeJS.ProcessEnv, ...args: string[]) =>
      worker.run(["setup", ...args, "-Vault", v], { cwd: tmp, env });
    const emptyPath = () => {
      const env = { ...process.env };
      const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
      const empty = path.join(tmp, `empty${n++}`);
      fs.mkdirSync(empty);
      env[key] = empty;
      return env;
    };

    it("calls nixe vault setup with the profile, language and vault, relays the report, then installs the skills of the profile", async () => {
      const v = vault();
      const { env, log, npxLog } = stubs();
      const r = await setup(v, env, "para", "-Language", "de");
      expect(r.status).toBe(0);
      const call = lines(log).find((l) => l.startsWith("vault setup"))!;
      expect(call).toBe(`vault setup para --language de --vault ${fs.realpathSync(v)}`);
      expect(r.stdout).toContain("profile para (language en)");
      expect(r.stdout).toContain("created  Inbox");
      expect(fs.existsSync(path.join(v, "setup-para"))).toBe(true);
      // the skills come from `nixe vault profiles --json`, after the setup
      expect(lines(npxLog)).toEqual(["skills add GravionLabs/nixe --skill vault-setup --skill vault-inbox -y"]);
      expect(lines(log).map((l) => l.split(" ").slice(0, 2).join(" ").replace(/^version .*/, "version"))).toEqual([
        "export --help",
        "version",
        "vault setup",
        "vault profiles",
      ]);
    });

    it("passes no --language without -Language", async () => {
      const v = vault();
      const { env, log } = stubs();
      expect((await setup(v, env, "school")).status).toBe(0);
      expect(lines(log).find((l) => l.startsWith("vault setup"))).not.toContain("--language");
    });

    it("-SkipInstall installs no skills", async () => {
      const v = vault();
      const { env, npxLog } = stubs();
      const r = await worker.run(["setup", "para", "-Vault", v, "-SkipInstall"], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("skipped npx skills");
      expect(lines(npxLog)).toEqual([]);
    });

    it("without nixe it says to install Nixe, stops and writes nothing", async () => {
      const v = vault();
      const r = await setup(v, emptyPath(), "para");
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toContain("install or update Nixe");
      expect(fs.readdirSync(v)).toEqual([]);
    });

    it("with a nixe of v1.25.0 (old usage, no other subcommand allowed) it names the minimum, stops and writes nothing", async () => {
      const v = vault();
      const { env, log, npxLog } = stubs();
      env.NIXE_USAGE = "usage: nixe <path>|-\n       nixe export <folder> --format pdf";
      env.NIXE_OLD = "1";
      const r = await setup(v, env, "para");
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toContain("install or update Nixe");
      expect(r.stdout + r.stderr).toContain("1.26.0");
      expect(fs.readdirSync(v)).toEqual([]);
      // only the probe ran: no `nixe vault`, no `nixe version`, the app was not started
      expect(lines(log)).toEqual(["export --help"]);
      expect(fs.existsSync(`${log}.app`)).toBe(false);
      expect(lines(npxLog)).toEqual([]);
    });

    it("with a new nixe below the minimum it stops with the same message", async () => {
      const v = vault();
      const { env, log, npxLog } = stubs();
      env.NIXE_VERSION = "1.25.9";
      const r = await setup(v, env, "para");
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toContain("install or update Nixe");
      expect(r.stdout + r.stderr).toContain("1.26.0");
      expect(fs.readdirSync(v)).toEqual([]);
      expect(lines(log)).toEqual(["export --help", "version"]);
      expect(lines(npxLog)).toEqual([]);
    });

    it("a newer nixe than the minimum runs setup", async () => {
      const { env } = stubs();
      env.NIXE_VERSION = "1.30.2";
      expect((await setup(vault(), env, "para", "-SkipInstall")).status).toBe(0);
    });

    it("a failing nixe vault profiles --json gives a clear message, not a parse error", async () => {
      const { env, npxLog } = stubs();
      env.NIXE_PROFILES_FAIL = "1";
      const r = await setup(vault(), env, "para");
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toContain("nixe vault profiles --json failed");
      expect(lines(npxLog)).toEqual([]);
    });

    it("refuses --help and -h as a profile name without calling nixe vault", async () => {
      for (const flag of ["--help", "-h"]) {
        const v = vault();
        const { env, log } = stubs();
        const r = await setup(v, env, flag);
        expect(r.status).not.toBe(0);
        expect(fs.readdirSync(v)).toEqual([]);
        expect(lines(log).filter((l) => l.startsWith("vault"))).toEqual([]);
      }
    });

    it("a refusal of nixe stops the skill before the install", async () => {
      const v = vault();
      const { env, npxLog } = stubs();
      env.NIXE_FAIL = "1";
      const r = await setup(v, env, "school", "-Language", "en");
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toContain("nixe: refused");
      expect(lines(npxLog)).toEqual([]);
    });

    it("needs a profile name", async () => {
      const { env } = stubs();
      expect((await setup(vault(), env)).status).not.toBe(0);
    });

    it("warns for an existing vault with both inbox and attachments on one folder", async () => {
      const v = vault({
        ".nixe/config.json": JSON.stringify({ language: "de", folders: { inbox: "00 Inbox", attachments: "00 Inbox" } }),
      });
      const { env } = stubs();
      const r = await worker.run(["setup", "school", "-Vault", v, "-SkipInstall"], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("warning:");
      expect(r.stdout).toContain("role attachments Anhänge");
    });

    it("the script names no profile, role or folder of a profile", () => {
      const src = fs.readFileSync(script, "utf-8");
      for (const w of ["para", "school", "teacher", "Exams", "Klausuren", "Subjects", "Profile.md", "profiles.json", "folders.json"])
        expect(src, w).not.toMatch(new RegExp(`['"\\s/]${w}[<'"\\s/>]`));
      for (const d of ["assets/en", "assets/de", "assets/profiles.json"]) expect(fs.existsSync(path.join(dir, d)), d).toBe(false);
    });
  });

  describe("core block (update)", () => {
    it("inserts a missing block and keeps the text", async () => {
      const v = vault({ "CLAUDE.md": "# Mine\n\n## Vault-specific rules\n\nown rule\n" });
      const r = await run(v, "update");
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("inserted");
      const md = claude(v);
      expect(md).toContain(START);
      expect(md.indexOf(START)).toBeLessThan(md.indexOf("## Vault-specific rules"));
      expect(md).toContain("own rule");
    });

    it("replaces a changed block, keeps the own section, then reports unchanged", async () => {
      const v = vault({
        "CLAUDE.md": `# V\n\n${START}\nold rules\n${END}\n\n## Vault-specific rules\n\nown rule\n`,
      });
      const r = await run(v, "update");
      expect(r.stdout).toContain("replaced");
      const md = claude(v);
      expect(md).not.toContain("old rules");
      expect(md).toContain("file notes only into a folder with a role");
      expect(md).toContain("own rule");
      expect((await run(v, "update")).stdout).toContain("unchanged");
    });

    it("still updates with a broken config", async () => {
      const v = vault({ ".nixe/config.json": "{ broken" });
      expect((await run(v, "update")).status).toBe(0);
    });

    it("replaces the block in AGENTS.md when the vault has one, and leaves CLAUDE.md alone", async () => {
      const v = vault({
        "AGENTS.md": `# V\n\n${START}\nold rules\n${END}\n\n## Vault-specific rules\n\nown rule\n`,
        "CLAUDE.md": "@AGENTS.md\n",
      });
      expect((await run(v, "update")).stdout).toContain("replaced");
      const md = fs.readFileSync(path.join(v, "AGENTS.md"), "utf-8");
      expect(md).toContain("file notes only into a folder with a role");
      expect(md).toContain("own rule");
      expect(claude(v)).toBe("@AGENTS.md\n");
    });

    it("creates CLAUDE.md when it is missing", async () => {
      const v = vault();
      expect((await run(v, "update")).stdout).toContain("created");
      expect(claude(v)).toContain("## Vault-specific rules");
    });
  });

  describe("update moves the rules to AGENTS.md (#1104)", () => {
    const old = `# V\r\n\r\n${START}\nold rules\n${END}\n\n## Vault-specific rules\n\nown rule ä\n`;
    const read = (v: string, f: string) => fs.readFileSync(path.join(v, f), "utf-8");

    it("-MoveRules moves the text byte for byte and leaves the import", async () => {
      const block = `${START}\n${fs.readFileSync(path.join(dir, "assets/core/CLAUDE-core.md"), "utf-8").trim()}\n${END}`;
      const text = `# V\n\n${block}\n\n## Vault-specific rules\n\nown rule ä\n`;
      const v = vault({ "CLAUDE.md": text });
      const r = await run(v, "update", "-MoveRules");
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("moved the rules");
      expect(read(v, "CLAUDE.md")).toBe("@AGENTS.md\n");
      expect(fs.readFileSync(path.join(v, "AGENTS.md")).equals(Buffer.from(text, "utf-8"))).toBe(true);
    });

    it("-MoveRules then replaces the core block in AGENTS.md", async () => {
      const v = vault({ "CLAUDE.md": old });
      await run(v, "update", "-MoveRules");
      const agents = read(v, "AGENTS.md");
      expect(agents).toContain("own rule ä");
      expect(agents).toContain("file notes only into a folder with a role");
      expect(agents).not.toContain("old rules");
    });

    it("uses git mv in a Git repository and commits nothing", async () => {
      const v = vault({ "CLAUDE.md": old });
      const git = (...a: string[]) => cp.execFileSync("git", ["-C", v, ...a], { encoding: "utf-8" });
      git("init", "-q");
      git("-c", "user.name=t", "-c", "user.email=t@t", "add", ".");
      git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
      const r = await run(v, "update", "-MoveRules");
      expect(r.stdout).toContain("git mv");
      expect(git("status", "--porcelain")).toMatch(/^R.\s+CLAUDE\.md -> AGENTS\.md/m);
      expect(git("rev-list", "--count", "HEAD").trim()).toBe("1");
    });

    it("without -MoveRules nothing is renamed and the report names the offer", async () => {
      const v = vault({ "CLAUDE.md": old });
      const r = await run(v, "update");
      expect(r.stdout).toContain("update -MoveRules");
      expect(fs.existsSync(path.join(v, "AGENTS.md"))).toBe(false);
      expect(read(v, "CLAUDE.md")).toContain("own rule ä");
    });

    it("rule text in both files is left unchanged, with the message", async () => {
      const v = vault({ "CLAUDE.md": "# A\nrule a\n", "AGENTS.md": "# B\nrule b\n" });
      const r = await run(v, "update", "-MoveRules");
      expect(r.stdout).toContain("both CLAUDE.md and AGENTS.md");
      expect(r.stdout).toContain("by hand");
      expect(read(v, "CLAUDE.md")).toBe("# A\nrule a\n");
      expect(read(v, "AGENTS.md")).toContain("rule b");
    });

    it("a second run changes nothing and reports nothing", async () => {
      const v = vault({ "CLAUDE.md": old });
      await run(v, "update", "-MoveRules");
      const agents = read(v, "AGENTS.md");
      const r = await run(v, "update", "-MoveRules");
      expect(r.stdout).not.toMatch(/moved the rules|both CLAUDE|offer/);
      expect(read(v, "AGENTS.md")).toBe(agents);
      expect(read(v, "CLAUDE.md")).toBe("@AGENTS.md\n");
    });

    it("a new vault with the import reports nothing about the rules", async () => {
      const v = vault({ "AGENTS.md": `# V\n\n${START}\nold\n${END}\n`, "CLAUDE.md": "@AGENTS.md\n" });
      const r = await run(v, "update");
      expect(r.stdout).not.toMatch(/moved the rules|both CLAUDE|offer/);
    });

    it("SKILL.md and the docs describe the step", () => {
      expect(fs.readFileSync(path.join(dir, "SKILL.md"), "utf-8")).toContain("-MoveRules");
      expect(fs.readFileSync(path.join(root, "docs/skills/vault.md"), "utf-8")).toContain("-MoveRules");
    });
  });

  describe("update moves the source (#1069)", () => {
    // fake npx: `add <src> --skill <name>` replaces the lock entry like the real one (source of the new one); NPX_MISSING lists names it lacks
    const fakeNpx = () => {
      const bin = path.join(tmp, `bin${n++}`);
      const log = path.join(bin, "npx.log");
      fs.mkdirSync(bin);
      fs.writeFileSync(
        path.join(bin, "npx.ps1"),
        [
          `Add-Content -LiteralPath '${log}' -Value ($args -join ' ')`,
          `if ($args[1] -eq 'add') {`,
          `  $name = $args[4]`,
          `  if ($name -in ($env:NPX_MISSING -split ',')) { exit 1 }`,
          `  $l = Get-Content skills-lock.json -Raw | ConvertFrom-Json -AsHashtable`,
          `  $l['skills'][$name]['source'] = $args[2]`,
          `  $l | ConvertTo-Json -Depth 6 | Set-Content skills-lock.json`,
          `}`,
          `exit 0`,
          ``,
        ].join("\n"),
        { mode: 0o755 },
      );
      const env = { ...process.env, NPX_MISSING: "" };
      const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
      env[key] = `${bin}${path.delimiter}${env[key]}`;
      return { env, log };
    };
    const entry = (source: string) => ({ source, sourceType: "github", computedHash: "x" });
    const lockOf = (names: string[], other: Record<string, string> = {}) =>
      JSON.stringify({
        version: 2,
        skills: {
          ...Object.fromEntries(names.map((k) => [k, entry("GravionLabs/skills")])),
          ...Object.fromEntries(Object.entries(other).map(([k, v]) => [k, entry(v)])),
        },
      });
    const sources = (v: string) =>
      Object.fromEntries(
        Object.entries(
          JSON.parse(fs.readFileSync(path.join(v, "skills-lock.json"), "utf-8")).skills,
        ).map(([k, e]) => [k, (e as { source: string }).source]),
      );

    it("moves the vault and school skills, keeps development skills and other sources", async () => {
      const v = vault({
        "skills-lock.json": lockOf(["vault-inbox", "vault-setup", "school-exam"], {
          implementation: "GravionLabs/skills",
          "ng-test": "somebody/else",
        }),
      });
      const { env, log } = fakeNpx();
      const r = await worker.run(["update", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(sources(v)).toEqual({
        "vault-inbox": "GravionLabs/nixe",
        "vault-setup": "GravionLabs/nixe",
        "school-exam": "GravionLabs/nixe",
        implementation: "GravionLabs/skills",
        "ng-test": "somebody/else",
      });
      for (const s of ["vault-inbox", "vault-setup", "school-exam"])
        expect(r.stdout).toContain(`moved skill ${s} from GravionLabs/skills to GravionLabs/nixe`);
      expect(r.stdout).not.toContain("implementation");
      expect(fs.readFileSync(log, "utf-8")).toContain(
        "skills add GravionLabs/nixe --skill vault-inbox -y",
      );
    });

    it("a second update moves nothing and says nothing about it", async () => {
      const v = vault({ "skills-lock.json": lockOf(["vault-clip", "school-summary"]) });
      const { env, log } = fakeNpx();
      await worker.run(["update", "-Vault", v], { cwd: tmp, env });
      fs.writeFileSync(log, "");
      const r = await worker.run(["update", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).not.toMatch(/moved|GravionLabs\/nixe/);
      expect(fs.readFileSync(log, "utf-8")).not.toContain("add");
    });

    it("reports a skill the new source lacks and leaves it installed", async () => {
      const v = vault({ "skills-lock.json": lockOf(["vault-clip", "vault-recipe"]) });
      const { env } = fakeNpx();
      env.NPX_MISSING = "vault-recipe";
      const r = await worker.run(["update", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("moved skill vault-clip");
      expect(r.stdout).toContain("not moved: vault-recipe");
      expect(sources(v)).toEqual({ "vault-clip": "GravionLabs/nixe", "vault-recipe": "GravionLabs/skills" });
    });

    it("does nothing without a lock file and leaves the lock alone with -SkipInstall", async () => {
      const v = vault();
      expect((await run(v, "update")).stdout).not.toContain("moved");
      const w = vault({ "skills-lock.json": lockOf(["vault-clip"]) });
      const r = await run(w, "update");
      expect(r.status).toBe(0);
      expect(sources(w)["vault-clip"]).toBe("GravionLabs/skills");
    });

    it("is skipped with the warning when npx is missing", async () => {
      const v = vault({ "skills-lock.json": lockOf(["vault-clip"]) });
      const env = { ...process.env };
      const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
      // the worker already runs, so an empty PATH only hides npx
      const empty = path.join(tmp, `nonpx${n++}`);
      fs.mkdirSync(empty);
      env[key] = empty;
      const r = await worker.run(["update", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("npx missing");
      expect(sources(v)["vault-clip"]).toBe("GravionLabs/skills");
    });
  });

  describe("update replaces committed copies of the old template skills (#1132)", () => {
    // fake npx: `add <src> --skill <name>` writes the lock entry and a skill directory; NPX_MISSING lists names it fails on
    const fakeNpx = () => {
      const bin = path.join(tmp, `bin${n++}`);
      const log = path.join(bin, "npx.log");
      fs.mkdirSync(bin);
      fs.writeFileSync(
        path.join(bin, "npx.ps1"),
        [
          `Add-Content -LiteralPath '${log}' -Value ($args -join ' ')`,
          `if ($args[1] -eq 'add') {`,
          `  $name = $args[4]`,
          `  if ($name -in ($env:NPX_MISSING -split ',')) { exit 1 }`,
          `  $l = if (Test-Path skills-lock.json) { Get-Content skills-lock.json -Raw | ConvertFrom-Json -AsHashtable } else { @{ version = 2; skills = @{} } }`,
          `  $l['skills'][$name] = @{ source = $args[2]; sourceType = 'github'; computedHash = 'x' }`,
          `  $l | ConvertTo-Json -Depth 6 | Set-Content skills-lock.json`,
          `  New-Item -ItemType Directory -Force ".claude/skills/$name" | Out-Null`,
          `  Set-Content ".claude/skills/$name/SKILL.md" "---\`nname: $name\`nsource: nixe\`n---"`,
          `}`,
          `exit 0`,
          ``,
        ].join("\n"),
        { mode: 0o755 },
      );
      const env = { ...process.env, NPX_MISSING: "" };
      const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
      env[key] = `${bin}${path.delimiter}${env[key]}`;
      return { env, log };
    };
    const copy = (name: string, dirName = name) => ({
      [`.claude/skills/${dirName}/SKILL.md`]: `---\nname: ${name}\ndescription: old\n---\nold copy\n`,
    });
    const gitIn = (v: string, ...a: string[]) =>
      cp.execFileSync("git", ["-C", v, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf-8" });
    const committed = (v: string) => {
      gitIn(v, "init", "-q");
      gitIn(v, "add", ".");
      gitIn(v, "commit", "-q", "-m", "init");
      return v;
    };
    const legacy = () =>
      committed(
        vault({
          ...copy("inbox"),
          ...copy("klausur"),
          ...copy("vault-pdf"),
          ...copy("my-skill"),
        }),
      );
    const lock = (v: string) =>
      fs.existsSync(path.join(v, "skills-lock.json"))
        ? JSON.parse(fs.readFileSync(path.join(v, "skills-lock.json"), "utf-8")).skills
        : {};
    const has = (v: string, n: string) => fs.existsSync(path.join(v, ".claude/skills", n));

    it("the map holds the thirteen old skills", () => {
      const m = JSON.parse(fs.readFileSync(path.join(dir, "assets/legacy-copies.json"), "utf-8"));
      expect(Object.keys(m)).toHaveLength(13);
      expect(m.inbox).toBe("vault-inbox");
      expect(m.klausur).toBe("school-exam");
      expect(m["vault-pdf"]).toBe("vault-pdf");
    });

    it("answer yes replaces the copies, keeps an own skill", async () => {
      const v = legacy();
      const { env, log } = fakeNpx();
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(Object.fromEntries(Object.entries(lock(v)).map(([k, e]) => [k, (e as { source: string }).source]))).toEqual({
        "vault-inbox": "GravionLabs/nixe",
        "school-exam": "GravionLabs/nixe",
        "vault-pdf": "GravionLabs/nixe",
      });
      expect(has(v, "inbox")).toBe(false);
      expect(has(v, "klausur")).toBe(false);
      expect(has(v, "vault-pdf")).toBe(true);
      expect(fs.readFileSync(path.join(v, ".claude/skills/vault-pdf/SKILL.md"), "utf-8")).toContain("source: nixe");
      expect(fs.readFileSync(path.join(v, ".claude/skills/my-skill/SKILL.md"), "utf-8")).toContain("old copy");
      expect(r.stdout).toContain("copy inbox → vault-inbox");
      expect(r.stdout).toContain("replaced copy inbox with vault-inbox");
      expect(r.stdout).toContain("replaced copy klausur with school-exam");
      expect(fs.readFileSync(log, "utf-8")).toContain("skills add GravionLabs/nixe --skill school-exam -y");
    });

    it("without an answer it lists the copies and changes nothing", async () => {
      const v = legacy();
      const { env, log } = fakeNpx();
      const r = await worker.run(["update", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("copy klausur → school-exam");
      expect(r.stdout).toContain("copies not replaced");
      expect(fs.readFileSync(log, "utf-8")).not.toContain("add");
      for (const n of ["inbox", "klausur", "vault-pdf", "my-skill"]) expect(has(v, n)).toBe(true);
      expect(lock(v)).toEqual({});
    });

    it("a failed install keeps its copy and reports it", async () => {
      const v = legacy();
      const { env } = fakeNpx();
      env.NPX_MISSING = "school-exam";
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("not replaced: klausur");
      expect(has(v, "klausur")).toBe(true);
      expect(has(v, "inbox")).toBe(false);
      expect(Object.keys(lock(v)).sort()).toEqual(["vault-inbox", "vault-pdf"]);
    });

    it("a vault without Git keeps every copy and reports it", async () => {
      const v = vault({ ...copy("inbox") });
      const { env } = fakeNpx();
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("kept: not committed");
      expect(r.stdout).not.toContain("replaced copy inbox");
      expect(fs.readFileSync(path.join(v, ".claude/skills/inbox/SKILL.md"), "utf-8")).toContain("old copy");
    });

    it("a copy with an uncommitted change or an extra file stays", async () => {
      const v = legacy();
      fs.appendFileSync(path.join(v, ".claude/skills/inbox/SKILL.md"), "local edit\n");
      fs.writeFileSync(path.join(v, ".claude/skills/klausur/extra.md"), "mine");
      const { env } = fakeNpx();
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("kept: not committed: inbox");
      expect(r.stdout).toContain("kept: not committed: klausur");
      expect(fs.readFileSync(path.join(v, ".claude/skills/inbox/SKILL.md"), "utf-8")).toContain("local edit");
      expect(has(v, "klausur")).toBe(true);
      expect(fs.existsSync(path.join(v, ".claude/skills/klausur/extra.md"))).toBe(true);
    });

    it("a copy under a gitignored path, or with an ignored extra file, stays", async () => {
      const v = vault({ ...copy("inbox"), ...copy("klausur"), ".gitignore": ".claude/skills/inbox/\n*.secret\n" });
      committed(v);
      fs.writeFileSync(path.join(v, ".claude/skills/klausur/notes.secret"), "mine");
      const { env } = fakeNpx();
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("kept: not committed: inbox");
      expect(r.stdout).toContain("kept: not committed: klausur");
      expect(fs.existsSync(path.join(v, ".claude/skills/inbox/SKILL.md"))).toBe(true);
      expect(fs.existsSync(path.join(v, ".claude/skills/klausur/notes.secret"))).toBe(true);
    });

    it("a copy in the folder of the new skill's name is not deleted after the install", async () => {
      const v = committed(vault({ ...copy("inbox", "vault-inbox") }));
      const { env } = fakeNpx();
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(has(v, "vault-inbox")).toBe(true);
      expect(fs.readFileSync(path.join(v, ".claude/skills/vault-inbox/SKILL.md"), "utf-8")).toContain("source: nixe");
    });

    it("an uncommitted copy in the folder of the new skill's name is neither installed over nor deleted", async () => {
      const v = vault({ ...copy("inbox", "vault-inbox") });
      const { env, log } = fakeNpx();
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("kept: not committed: inbox");
      expect(fs.readFileSync(log, "utf-8")).not.toContain("--skill vault-inbox");
      expect(fs.readFileSync(path.join(v, ".claude/skills/vault-inbox/SKILL.md"), "utf-8")).not.toContain("source: nixe");
    });

    it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a failing removal is reported and update goes on", async () => {
      const v = legacy();
      // a read-only copy folder makes its removal fail (the install writes beside it)
      const locked = ["inbox", "klausur"].map((n) => path.join(v, ".claude/skills", n));
      const { env } = fakeNpx();
      for (const d of locked) fs.chmodSync(d, 0o555);
      try {
        const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("not removed: inbox");
        expect(r.stdout).toContain("not removed: klausur");
        expect(r.stdout).toContain("rules file core block");
      } finally {
        for (const d of locked) fs.chmodSync(d, 0o755);
      }
    });

    it("a second update finds nothing", async () => {
      const v = legacy();
      const { env, log } = fakeNpx();
      await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      fs.writeFileSync(log, "");
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.stdout).not.toMatch(/copy |replaced/);
      expect(fs.readFileSync(log, "utf-8")).not.toContain("add");
    });

    it("never touches an unknown directory, a skill of the lock or a copy found by its name only", async () => {
      const v = committed(vault({
        ...copy("inbox", "mine"), // directory name differs: the name: counts
        ...copy("recipe"),
        ...copy("clip"),
        "skills-lock.json": JSON.stringify({ version: 2, skills: { recipe: { source: "somebody/else" } } }),
        ".claude/skills/notes/SKILL.md": "---\nname: notes\n---\n",
        ".agents/skills/zeitstrahl/SKILL.md": "---\nname: zeitstrahl\n---\n",
      }));
      const { env } = fakeNpx();
      const r = await worker.run(["update", "-Yes", "-Vault", v], { cwd: tmp, env });
      expect(r.status).toBe(0);
      expect(has(v, "recipe")).toBe(true);
      expect(has(v, "notes")).toBe(true);
      expect(has(v, "mine")).toBe(false);
      expect(has(v, "clip")).toBe(false);
      expect(fs.existsSync(path.join(v, ".agents/skills/zeitstrahl"))).toBe(false);
      expect(lock(v).recipe.source).toBe("somebody/else");
      expect(r.stdout).not.toContain("copy recipe");
      expect(Object.keys(lock(v)).sort()).toEqual(["recipe", "school-timeline", "vault-clip", "vault-inbox"]);
    });

    it("-SkipInstall installs and removes nothing", async () => {
      const v = legacy();
      const r = await run(v, "update", "-Yes");
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("copy inbox → vault-inbox");
      expect(has(v, "inbox")).toBe(true);
    });

    it("the docs describe the step", () => {
      const s = fs.readFileSync(path.join(dir, "SKILL.md"), "utf-8");
      const m = fs.readFileSync(path.join(dir, "references/source-move.md"), "utf-8");
      expect(s).toContain("legacy-copies.json");
      expect(s).toContain("update -Yes");
      expect(m).toContain("Committed copies of the old template skills");
    });
  });

  describe("SKILL.md (#1087)", () => {
    it("names the probe, says that setup needs Nixe and lists no profile assets", () => {
      const s = fs.readFileSync(path.join(dir, "SKILL.md"), "utf-8");
      expect(s).toContain("nixe export --help");
      expect(s).toContain("`nixe version`");
      expect(s).toContain("1.26.0");
      expect(s).toContain("`nixe vault setup <profile>`");
      expect(s).toMatch(/`setup` needs Nixe/);
      expect(s).toContain("nixe vault profiles --json");
      expect(s).not.toContain("profiles.json");
      expect(s.split("\n")[2]).toContain("teacher");
    });
  });

  describe("inbox and attachments (#1000)", () => {
    const config = (folders: Record<string, string>, language = "de") => ({
      ".nixe/config.json": JSON.stringify({ language, folders }),
    });
    const expectProposal = (out: string, name: string) => {
      expect(out).toContain("'attachments'");
      expect(out).toContain("'inbox'");
      expect(out).toContain(`role attachments ${name}`);
    };

    it("role refuses attachments on the inbox of a German vault", async () => {
      const v = vault(config({ inbox: "Inbox" }));
      const r = await run(v, "role", "attachments", "Inbox");
      expect(r.status).not.toBe(0);
      expectProposal(r.stdout + r.stderr, "Anhänge");
      expect(cfg(v).folders.attachments).toBeUndefined();
    });

    it.each([
      ["inbox on attachments", { attachments: "Files" }, ["role", "inbox", "./files/"]],
      ["attachments on the default inbox", {}, ["role", "attachments", "Inbox"]],
      ["inbox on the default attachments", {}, ["role", "inbox", "Attachments"]],
      [
        "removing a role so that the default clashes",
        { inbox: "In", attachments: "Inbox" },
        ["role", "-Remove", "inbox"],
      ],
    ])("role refuses %s", async (_n, folders, args) => {
      const v = vault(config(folders, "en"));
      const r = await run(v, ...args);
      expect(r.status).not.toBe(0);
      expectProposal(r.stdout + r.stderr, "Attachments");
      expect(cfg(v).folders).toEqual(folders);
    });

    it.each([
      ["update", ["update"]],
      ["role -List", ["role", "-List"]],
    ])("%s warns for an existing vault with both on one folder", async (_n, args) => {
      const v = vault(config({ inbox: "00 Inbox", attachments: "00 Inbox" }));
      const r = await run(v, ...args);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("warning:");
      expectProposal(r.stdout, "Anhänge");
      expect(cfg(v).folders.attachments).toBe("00 Inbox");
    });

    it("the proposed command resolves the warning", async () => {
      const v = vault(config({ attachments: "Inbox" }));
      const r = await run(v, "role", "attachments", "Anhänge");
      expect(r.status).toBe(0);
      expect(r.stdout).not.toContain("warning:");
    });
  });

  describe("role", () => {
    it("sets, lists and removes a role", async () => {
      const v = vault();
      expect((await run(v, "role", "recipes", "Areas/Cook", "Recipes")).status).toBe(0);
      expect(cfg(v).folders.recipes).toEqual({ path: "Areas/Cook", description: "Recipes" });
      expect(fs.existsSync(path.join(v, "Areas/Cook"))).toBe(true);
      expect((await run(v, "role", "inbox", "In")).status).toBe(0);
      expect(cfg(v).folders.inbox).toBe("In");
      const l = await run(v, "role", "-List");
      expect(l.stdout).toContain("recipes");
      expect((await run(v, "role", "-Remove", "recipes")).status).toBe(0);
      expect(cfg(v).folders.recipes).toBeUndefined();
    });

    it.each([
      ["own role without description", ["role", "recipes", "R"]],
      ["path outside the vault", ["role", "inbox", "../x"]],
      ["absolute path", ["role", "inbox", "/tmp/x"]],
      ["invalid name", ["role", "Bad Name", "x", "d"]],
    ])("rejects %s", async (_n, args) => {
      const v = vault();
      expect((await run(v, ...args)).status).not.toBe(0);
    });

    it("rejects a second role for one folder and removing an unknown role", async () => {
      const v = vault();
      expect((await run(v, "role", "notes", "N", "Notes")).status).toBe(0);
      expect((await run(v, "role", "other", "n", "Other")).status).not.toBe(0);
      expect((await run(v, "role", "-Remove", "nope")).status).not.toBe(0);
    });
  });
});
