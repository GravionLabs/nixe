import { describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import * as fs from "fs";
import * as path from "path";

// #1085: the profiles as manifests (ADR 0019). Until #1087 the script keeps its own assets;
// these tests keep manifests and old assets equal.
const root = path.resolve(__dirname, "../../..");
const profilesDir = path.join(root, "src-tauri/profiles");
const schemaFile = path.join(root, "schemas/vault-profile.schema.json");
const invalidDir = path.join(root, "schemas/fixtures/vault-profile/invalid");
const setupAssets = path.join(root, "skills/vault/vault-setup/assets");
const script = fs.readFileSync(
  path.join(root, "skills/vault/vault-setup/scripts/Invoke-VaultSetup.ps1"),
  "utf-8",
);

const text = (...p: string[]) => fs.readFileSync(path.join(...p), "utf-8");
const json = (...p: string[]) => JSON.parse(text(...p));

type Localized = Record<string, string>;
interface Role {
  path: Localized;
  description?: Localized;
  below?: string;
  belowIfPresent?: { role: string; path: Localized };
}
interface AssetFile {
  asset: string;
  name: Localized;
}
interface Manifest {
  id: string;
  languages: string[];
  roles: Record<string, Role>;
  files?: Record<string, AssetFile>;
  templates?: AssetFile[];
  agents: { asset: string; headings: string[] };
  skills: string[];
}

const ids = ["para", "school", "teacher"];
const manifest = (id: string): Manifest => json(profilesDir, id, "profile.json");

const validate = new Ajv2020({ allErrors: true }).compile(json(schemaFile));

// Where each profile's old assets live, and the files that are not templates.
const oldDir = (id: string, lang: string) =>
  ({
    para: path.join(setupAssets, lang),
    school: path.join(root, "skills/school/school-summary/assets", lang),
    teacher: path.join(root, "skills/teach/teach-summary/assets", lang),
  })[id]!;
const oldRules = { para: "CLAUDE-para.md", school: "CLAUDE-school.md", teacher: "CLAUDE-teacher.md" };

// The names the script gives a folder below `areas` (school, teacher) and the German exam template.
function scriptName(variable: "school" | "teaching", lang: string): string {
  const re = new RegExp(
    `\\$name = if \\(\\$assetLang -eq 'de'\\) \\{ '([^']+)' \\} else \\{ '([^']+)' \\}`,
    "g",
  );
  const found = [...script.matchAll(re)].map((m) => ({ de: m[1]!, en: m[2]! }));
  const pick = found.find((n) => n.en === (variable === "school" ? "School" : "Teaching"));
  return (pick as Record<string, string>)[lang]!;
}
function oldExamName(lang: string): string {
  const m = script.match(/\$examName = if \(\$assetLang -eq 'de'\) \{ '([^']+)' \} else \{ '([^']+)' \}/)!;
  return lang === "de" ? m[1]! : m[2]!;
}

function effective(m: Manifest, role: string, lang: string): string {
  const r = m.roles[role]!;
  const own = r.path[lang];
  return r.below ? `${m.roles[r.below]!.path[lang]}/${own}` : (own ?? "");
}

/** What differs between a manifest and the old assets of one language; empty when they agree. */
function differences(m: Manifest, lang: string): string[] {
  const out: string[] = [];
  const dir = oldDir(m.id, lang);
  const old = json(dir, "folders.json");
  const roles = Object.keys(m.roles);
  if (JSON.stringify(roles.sort()) !== JSON.stringify(Object.keys(old.folders).sort()))
    out.push(`roles: ${roles.join()} vs ${Object.keys(old.folders).join()}`);
  for (const [role, folder] of Object.entries<string>(old.folders))
    if (m.roles[role] && effective(m, role, lang) !== folder)
      out.push(`folder ${role}: ${effective(m, role, lang)} vs ${folder}`);
  if (effective(m, "templates", lang) !== old.templates.folder) out.push("templates folder");
  // the rule "below areas" lives in the script
  for (const [role, kind] of [["subjects", "school"], ["teaching", "teaching"]] as const) {
    const r = m.roles[role];
    if (r?.belowIfPresent && (r.belowIfPresent.role !== "areas" || r.belowIfPresent.path[lang] !== scriptName(kind, lang)))
      out.push(`${role}: belowIfPresent`);
  }
  // file roles
  const oldFiles: Record<string, string> = old.files ?? {};
  const files = m.files ?? {};
  if (JSON.stringify(Object.keys(files).sort()) !== JSON.stringify(Object.keys(oldFiles).sort()))
    out.push("file roles");
  for (const [role, f] of Object.entries(files)) {
    if (f.name[lang] !== oldFiles[role]) out.push(`file ${role}: ${f.name[lang]} vs ${oldFiles[role]}`);
    if (text(profilesDir, m.id, "assets", lang, f.asset) !== text(dir, "Profile.md"))
      out.push(`file ${role}: content`);
  }
  // templates: name in the vault -> old file
  const oldTemplates: Record<string, string> = {};
  if (m.id === "para") {
    for (const f of fs.readdirSync(path.join(dir, "templates"))) oldTemplates[f] = path.join(dir, "templates", f);
  } else if (m.id === "teacher") {
    for (const f of fs.readdirSync(dir))
      if (f.endsWith(".md") && f !== "Profile.md" && f !== oldRules.teacher) oldTemplates[f] = path.join(dir, f);
  } else {
    oldTemplates[oldExamName(lang)] = path.join(dir, "Exam.md");
  }
  const names = (m.templates ?? []).map((t) => t.name[lang]!);
  if (JSON.stringify([...names].sort()) !== JSON.stringify(Object.keys(oldTemplates).sort()))
    out.push(`templates: ${names.join()} vs ${Object.keys(oldTemplates).join()}`);
  for (const t of m.templates ?? []) {
    const o = oldTemplates[t.name[lang]!];
    if (!o || text(profilesDir, m.id, "assets", lang, t.asset) !== text(o)) out.push(`template ${t.name[lang]}: content`);
  }
  // rules and skills
  const section = text(dir, oldRules[m.id as keyof typeof oldRules]);
  if (text(profilesDir, m.id, "assets", lang, m.agents.asset) !== section) out.push("rules text");
  if (!m.agents.headings.includes(section.trim().split("\n")[0]!)) out.push("rules heading");
  const skills = json(setupAssets, "profiles.json")[m.id].skills;
  if (JSON.stringify(m.skills) !== JSON.stringify(skills)) out.push("skills");
  return out;
}

describe("vault profiles (#1085)", () => {
  it("has the three built-in profiles, named like their folder", () => {
    expect(fs.readdirSync(profilesDir).filter((d) => d !== "_core").sort()).toEqual(ids);
    for (const id of ids) expect(manifest(id).id).toBe(id);
  });

  it.each(ids)("the manifest of %s validates against the schema", (id) => {
    expect(validate(manifest(id)), JSON.stringify(validate.errors)).toBe(true);
  });

  it.each(ids)("%s: English and German cover the same roles, files and templates", (id) => {
    const m = manifest(id);
    expect(m.languages).toEqual(["en", "de"]);
    const covered = (lang: string) => ({
      roles: Object.keys(m.roles).filter((r) => m.roles[r]!.path[lang] !== undefined).sort(),
      below: Object.keys(m.roles).filter((r) => m.roles[r]!.belowIfPresent?.path[lang] !== undefined).sort(),
      described: Object.keys(m.roles).filter((r) => m.roles[r]!.description?.[lang] !== undefined).sort(),
      files: Object.keys(m.files ?? {}).filter((f) => m.files![f]!.name[lang] !== undefined).sort(),
      templates: (m.templates ?? []).filter((t) => t.name[lang] !== undefined).length,
    });
    expect(covered("de")).toEqual(covered("en"));
    expect(covered("en").roles).toEqual(Object.keys(m.roles).sort());
    for (const lang of m.languages) {
      for (const f of [...Object.values(m.files ?? {}), ...(m.templates ?? [])])
        expect(fs.existsSync(path.join(profilesDir, id, "assets", lang, f.asset)), `${lang}/${f.asset}`).toBe(true);
      expect(fs.existsSync(path.join(profilesDir, id, "assets", lang, m.agents.asset))).toBe(true);
    }
  });

  it.each(ids)("%s: an own role has a description in every language", (id) => {
    const m = manifest(id);
    const standard = Object.keys(json(root, "schemas/vault-config.schema.json").properties.folders.properties);
    const missing = Object.entries(m.roles)
      .filter(([role]) => !standard.includes(role))
      .flatMap(([role, r]) => m.languages.filter((l) => !r.description?.[l]).map((l) => `${role} ${l}`));
    expect(missing).toEqual([]);
  });

  it("the roles named by below and belowIfPresent exist or are standard roles", () => {
    const dangling = ids.flatMap((id) => {
      const m = manifest(id);
      return Object.values(m.roles)
        .filter((r) => r.below && !m.roles[r.below])
        .map((r) => `${id}: ${r.below}`);
    });
    expect(dangling).toEqual([]);
  });

  it("no manifest key and no asset text names an agent or a harness", () => {
    const files: string[] = [];
    const walk = (d: string) =>
      fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else files.push(p);
      });
    walk(profilesDir);
    const naming = files.filter((f) => /claude|copilot|codex|opencode|cursor|gemini/i.test(text(f)));
    expect(naming).toEqual([]);
  });

  describe.each(ids.flatMap((id) => ["en", "de"].map((lang) => [id, lang] as const)))(
    "agreement with the old assets: %s %s",
    (id, lang) => {
      it("holds", () => {
        expect(differences(manifest(id), lang)).toEqual([]);
      });

      it("fails when a folder name is changed on one side only", () => {
        const m = manifest(id);
        const changed = structuredClone(m);
        const role = Object.keys(changed.roles).find((r) => r !== "templates")!;
        changed.roles[role]!.path[lang] += "X";
        expect(differences(changed, lang).length).toBeGreaterThan(0);
        const other = structuredClone(m);
        other.skills.pop();
        expect(differences(other, lang)).toContain("skills");
      });
    },
  );

  it("the core block equals the old one except for the path of the script", () => {
    const old = text(setupAssets, "core/CLAUDE-core.md");
    const core = text(profilesDir, "_core/AGENTS-core.md");
    const fixed = old.replace(
      "`pwsh .claude/skills/vault-inbox/scripts/Get-VaultRoles.ps1`",
      "the skill `vault-inbox` lists them",
    );
    expect(core).toBe(fixed);
  });

  describe("an invalid manifest is refused with the path of the fault", () => {
    const faults: Record<string, string> = {
      "role-without-english-name.json": "/roles/inbox/path",
      "folder-name-leaves-the-vault.json": "/roles/clippings/path/de",
      "heading-without-hashes.json": "/agents/headings/0",
      "below-and-below-if-present.json": "/roles/clippings",
      "version-as-text.json": "/version",
      "unknown-key.json": "",
    };
    it("has a fixture for every file", () => {
      expect(fs.readdirSync(invalidDir).sort()).toEqual(Object.keys(faults).sort());
    });
    it.each(Object.entries(faults))("%s", (file, where) => {
      expect(validate(json(invalidDir, file))).toBe(false);
      expect(validate.errors!.map((e) => e.instancePath)).toContain(where);
    });
  });
});
