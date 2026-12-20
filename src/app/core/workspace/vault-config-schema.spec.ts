import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { STANDARD_FOLDER_ROLES as DIALOG_ROLES } from "./folder-roles.service";
import { STANDARD_FOLDER_ROLES, vaultConfigSchema } from "./vault-config-schema";

const ROOT = resolve(__dirname, "../../../../schemas");
const FIXTURES = resolve(ROOT, "fixtures/vault-config");

function fixtures(dir: string): [string, unknown][] {
  const files = readdirSync(resolve(FIXTURES, dir)).sort();
  expect(files.length).toBeGreaterThan(0);
  return files.map((f) => [f, JSON.parse(readFileSync(resolve(FIXTURES, dir, f), "utf8"))]);
}

describe("vaultConfigSchema", () => {
  it.each(fixtures("valid"))("accepts the fixture %s and keeps what it holds", (_name, json) => {
    const parsed = vaultConfigSchema.safeParse(json);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(json);
  });

  it.each(fixtures("invalid"))("rejects the fixture %s like the JSON Schema", (_name, json) => {
    expect(vaultConfigSchema.safeParse(json).success).toBe(false);
  });

  // The rules of the core are the ones a schema cannot carry; the shape is fine.
  it.each(fixtures("faults"))("accepts the fixture %s: its fault is the core's", (_name, json) => {
    expect(vaultConfigSchema.safeParse(json).success).toBe(true);
  });

  it("names the same standard roles as the JSON Schema", () => {
    const json = JSON.parse(readFileSync(resolve(ROOT, "vault-config.schema.json"), "utf8"));
    expect([...STANDARD_FOLDER_ROLES].sort()).toEqual(
      Object.keys(json.properties.folders.properties).sort(),
    );
    expect(Object.keys(vaultConfigSchema.shape).sort()).toEqual(
      Object.keys(json.properties).sort(),
    );
  });

  it("offers the same standard roles in the folder role dialog", () => {
    expect([...DIALOG_ROLES]).toEqual([...STANDARD_FOLDER_ROLES]);
  });

  it("points at the own role that has no description", () => {
    const result = vaultConfigSchema.safeParse({ folders: { recipes: "Rezepte" } });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["folders", "recipes"]);
  });
});
