import { describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import * as fs from "fs";
import * as path from "path";

// #1085: the profiles as manifests (ADR 0019); #1087 removed the old assets of the script.
const root = path.resolve(__dirname, "../../..");
const profilesDir = path.join(root, "src-tauri/profiles");
const schemaFile = path.join(root, "schemas/vault-profile.schema.json");
const invalidDir = path.join(root, "schemas/fixtures/vault-profile/invalid");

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
