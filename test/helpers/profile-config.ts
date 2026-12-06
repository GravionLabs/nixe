import * as fs from "fs";
import * as path from "path";

const profiles = path.resolve(__dirname, "../../src-tauri/profiles");

interface Manifest {
  roles: Record<string, { path: Record<string, string> }>;
  files?: Record<string, { name: Record<string, string> }>;
  templates?: { asset: string; name: Record<string, string> }[];
}

export const manifestOf = (id: string): Manifest =>
  JSON.parse(fs.readFileSync(path.join(profiles, id, "profile.json"), "utf-8"));

/** The `.nixe/config.json` that `nixe vault setup <id>` writes into an empty vault (the folders at their plain names). */
export function profileConfig(id: string, lang: string) {
  const m = manifestOf(id);
  return {
    language: lang,
    folders: Object.fromEntries(Object.entries(m.roles).map(([r, v]) => [r, v.path[lang]])),
    files: Object.fromEntries(Object.entries(m.files ?? {}).map(([r, v]) => [r, v.name[lang]])),
    templates: { folder: m.roles.templates?.path[lang] },
  };
}

/** The text of a profile asset, e.g. `profileAsset("school", "de", "Profile.md")`. */
export const profileAsset = (id: string, lang: string, file: string) =>
  fs.readFileSync(path.join(profiles, id, "assets", lang, file), "utf-8");
