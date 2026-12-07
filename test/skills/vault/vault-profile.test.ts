import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PwshWorker } from "../../helpers/pwsh-worker";

// #1110: the skill writes an own vault profile and checks it with the core.
const root = path.resolve(__dirname, "../../..");
const skill = path.join(root, "skills/vault/vault-profile");
const example = path.join(skill, "references/example");
const json = (p: string) => JSON.parse(fs.readFileSync(p, "utf-8"));
const manifest = json(path.join(example, "profile.json"));
const skillText = fs.readFileSync(path.join(skill, "SKILL.md"), "utf-8");

describe("vault-profile (#1110)", () => {
  it("the example profile is valid against the schema", () => {
    const validate = new Ajv2020({ allErrors: true }).compile(
      json(path.join(root, "schemas/vault-profile.schema.json")),
    );
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
  });

  it("the example has every asset in every language, descriptions for own roles and the headings", () => {
    const standard = Object.keys(
      json(path.join(root, "schemas/vault-config.schema.json")).properties.folders.properties,
    );
    const undescribed = Object.entries<{ description?: object }>(manifest.roles)
      .filter(([key, role]) => !standard.includes(key) && !role.description)
      .map(([key]) => key);
    expect(undescribed).toEqual([]);
    const assets = [manifest.agents, manifest.welcome, ...manifest.templates].map((a) => a.asset);
    for (const lang of manifest.languages)
      for (const a of assets)
        expect(fs.existsSync(path.join(example, "assets", lang, a)), `${lang}/${a}`).toBe(true);
    manifest.languages.forEach((lang: string, i: number) => {
      const agents = fs.readFileSync(path.join(example, "assets", lang, "AGENTS.md"), "utf-8");
      expect(agents.startsWith(`${manifest.agents.headings[i]}\n`)).toBe(true);
    });
  });

  it("the skill names the minimum Nixe, waits for the approval and stays within 100 lines", () => {
    expect(skillText).toContain("Nixe 1.28.0 or newer");
    expect(skillText).toContain("Write nothing before the user approves");
    expect(skillText).toContain("never writes into a vault");
    expect(skillText.trimEnd().split("\n").length).toBeLessThanOrEqual(100);
  });
});

describe("Invoke-VaultProfile.ps1", () => {
  let worker: PwshWorker;
  let tmp: string;
  let n = 0;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-profile-test-"));
    worker = new PwshWorker(path.join(skill, "scripts/Invoke-VaultProfile.ps1"));
  });
  afterAll(() => {
    worker.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  // A stub of nixe on the PATH with its own app data folder: `vault profiles --json` lists the built-in
  // ids and the folders of own profiles (NIXE_FAULT: names it on stderr instead), `vault setup --dry-run`
  // prints a report (NIXE_REFUSE: exit 3). Any other call counts as "the app started".
  const setup = (draftManifest: object = manifest) => {
    const base = path.join(tmp, `c${++n}`);
    const bin = path.join(base, "bin");
    const data = path.join(base, "data");
    const draft = path.join(base, "draft");
    fs.mkdirSync(bin, { recursive: true });
    fs.cpSync(example, draft, { recursive: true });
    fs.writeFileSync(path.join(draft, "profile.json"), JSON.stringify(draftManifest));
    const appData =
      process.platform === "darwin"
        ? path.join(data, "Library/Application Support")
        : data;
    const profiles = path.join(appData, "dev.nixe.app", "profiles");
    const log = path.join(base, "nixe.log");
    fs.writeFileSync(
      path.join(bin, "nixe.ps1"),
      [
        `Add-Content -LiteralPath '${log}' -Value ($args -join ' ')`,
        `if ($args[0] -eq 'export') { Write-Output 'usage: nixe <path>|-'; Write-Output '       nixe version [--json]'; exit 2 }`,
        `if ($args[0] -eq 'version') { Write-Output $(if ($env:NIXE_VERSION) { $env:NIXE_VERSION } else { '1.28.0' }); exit 0 }`,
        `if ($args[1] -eq 'profiles') {`,
        `  $list = @('para', 'school', 'teacher' | ForEach-Object { @{ id = $_; source = 'builtin' } })`,
        `  foreach ($d in @(Get-ChildItem -LiteralPath '${profiles}' -Directory -ErrorAction SilentlyContinue)) {`,
        `    if ($env:NIXE_FAULT) { Write-Error "nixe: $($d.FullName): $env:NIXE_FAULT" -ErrorAction Continue } else { $list += @{ id = $d.Name; source = 'own' } }`,
        `  }`,
        `  Write-Output (ConvertTo-Json @($list)); exit 0`,
        `}`,
        `if ($args[1] -eq 'setup' -and $args -contains '--dry-run') {`,
        `  if ($env:NIXE_REFUSE) { Write-Error 'nixe: two roles share a folder' -ErrorAction Continue; exit 3 }`,
        `  Write-Output "profile $($args[2]) (language $($args[5]))"; Write-Output 'created  Pupils/'; exit 0`,
        `}`,
        `exit 99`,
      ].join("\n"),
    );
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      HOME: data,
      XDG_DATA_HOME: data,
      APPDATA: data,
      NIXE_VERSION: "",
      NIXE_FAULT: "",
      NIXE_REFUSE: "",
    };
    const run = (...args: string[]) => worker.run(args, { cwd: base, env });
    const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf-8").trim().split("\n") : []);
    return { env, draft, profiles, run, calls, target: path.join(profiles, "music-school") };
  };

  it("installs the profile, checks it is listed and dry-runs every language on an empty folder", async () => {
    const t = setup();
    const r = await t.run("install", t.draft);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`written: ${t.target}`);
    expect(r.stdout).toContain("created  Pupils/");
    expect(fs.existsSync(path.join(t.target, "assets/de/templates/Pupil.md"))).toBe(true);
    const dry = t.calls().filter((c) => c.startsWith("vault setup"));
    expect(dry.map((c) => c.split(" ").slice(0, 6).join(" "))).toEqual([
      "vault setup music-school --dry-run --language en",
      "vault setup music-school --dry-run --language de",
    ]);
  });

  it.each(["para", "school", "teacher"])("refuses the built-in id %s", async (id) => {
    const t = setup({ ...manifest, id });
    const r = await t.run("install", t.draft);
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toContain("built-in profile");
    expect(fs.existsSync(t.profiles)).toBe(false);
  });

  it("refuses an id that would leave the profiles folder", async () => {
    const t = setup({ ...manifest, id: "../x" });
    const r = await t.run("install", t.draft);
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toContain("/id");
    expect(fs.existsSync(t.profiles)).toBe(false);
  });

  it("never overwrites an own profile", async () => {
    const t = setup();
    fs.mkdirSync(t.target, { recursive: true });
    fs.writeFileSync(path.join(t.target, "profile.json"), "mine");
    const r = await t.run("install", t.draft);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(path.join(t.target, "profile.json"), "utf-8")).toBe("mine");
  });

  it("relays the fault by field and removes the copy", async () => {
    const t = setup();
    t.env.NIXE_FAULT = "is not of type integer (/version)";
    const r = await t.run("install", t.draft);
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toContain("(/version)");
    expect(fs.existsSync(t.target)).toBe(false);
  });

  it("removes the copy when the dry run refuses", async () => {
    const t = setup();
    t.env.NIXE_REFUSE = "1";
    const r = await t.run("install", t.draft);
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toContain("two roles share a folder");
    expect(fs.existsSync(t.target)).toBe(false);
  });

  it("stops below the minimum Nixe and writes nothing", async () => {
    const t = setup();
    t.env.NIXE_VERSION = "1.27.0";
    const r = await t.run("install", t.draft);
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toContain("Nixe 1.28.0 or newer");
    expect(fs.existsSync(t.profiles)).toBe(false);
    expect(t.calls().some((c) => c.startsWith("vault"))).toBe(false);
  });

  it("check prints the folder of own profiles and the taken ids", async () => {
    const t = setup();
    const r = await t.run("check");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`own profiles: ${t.profiles}`);
    expect(r.stdout).toContain("taken id: para (builtin)");
  });
});
