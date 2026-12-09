// The built-in vault profiles of the demo (#1321), from the manifests of the Rust core, and a preview of
// what they create. The preview lists the paths of the manifests; the engine itself is not ported.
import type { ProfileInfo, ProfileReport } from "../../app/core/file/backend";
import para from "../../../src-tauri/profiles/para/profile.json";
import school from "../../../src-tauri/profiles/school/profile.json";
import teacher from "../../../src-tauri/profiles/teacher/profile.json";

type Text = Record<string, string>;

interface Manifest {
  id: string;
  version: number;
  name: Text;
  description: Text;
  languages: string[];
  roles: Record<string, { path: Text; below?: string }>;
  files: Record<string, { name: Text }>;
  templates: { name: Text }[];
  welcome: { name: Text };
  skills: string[];
}

const MANIFESTS: Manifest[] = [para, school, teacher];

export const DEMO_PROFILES: ProfileInfo[] = MANIFESTS.map((m) => ({
  id: m.id,
  version: m.version,
  name: m.name,
  description: m.description,
  languages: m.languages,
  skills: m.skills,
  source: "builtin",
}));

/** What creating a vault from `ids` would write, one report per profile. */
export function previewProfiles(ids: string[], language: string): ProfileReport[] {
  return ids.map((id) => {
    const m = MANIFESTS.find((x) => x.id === id);
    if (!m) throw `unknown profile ${id}`;
    const text = (t: Text): string => t[language] ?? t["en"]!;
    const path = (role: string): string => {
      const { path: own, below } = m.roles[role]!;
      return below ? `${path(below)}/${text(own)}` : text(own);
    };
    const folders = Object.keys(m.roles)
      // "." is the vault itself.
      .filter((role) => path(role) !== ".")
      .map((role) => `${path(role)}/`);
    const welcome = text(m.welcome.name);
    const files = [
      ...Object.values(m.files).map((f) => text(f.name)),
      ...m.templates.map((t) => `${path("templates")}/${text(t.name)}`),
      "AGENTS.md",
      "CLAUDE.md",
      ".nixe/config.json",
      welcome,
    ];
    return {
      profile: id,
      version: m.version,
      language,
      paths: [...folders, ...files].map((p) => ({ path: p, status: "created" as const })),
      welcome,
      notices: [],
    };
  });
}
