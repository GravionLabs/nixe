import { z } from "../zod";

import type { PluginFolder } from "../file/backend";

/** The id prefixes the plugin's commands, so its characters are limited. */
export const PLUGIN_MANIFEST = z.object({
  id: z.string().regex(/^[\w-]+$/),
  name: z.string().min(1),
  version: z.string().min(1),
});

/** One entry of the plugin list in the settings. */
export interface PluginEntry {
  /** The name of the folder in `.nixe/plugins/`. */
  id: string;
  /** The name in the manifest; the id while the manifest is invalid. */
  name: string;
  /** Empty while the manifest is invalid. */
  version: string;
  /** Why the plugin cannot be enabled. */
  error: string | null;
  /** Never true with an `error`. */
  enabled: boolean;
  /** Enabled once, but the files changed since: enabling asks again (#1617). Never with an `error`. */
  changed: boolean;
  /** The hash of the files the list was read for; enabling sends it back. Null with an `error`. */
  sha256: string | null;
}

/** The entry of a plugin folder; an invalid manifest gives one with its error. */
export function pluginEntry(folder: PluginFolder): PluginEntry {
  const { id } = folder;
  const invalid = (error: string): PluginEntry => ({
    id,
    name: id,
    version: "",
    error,
    enabled: false,
    changed: false,
    sha256: null,
  });
  if (folder.fault === "link")
    return invalid($localize`:@@plugins.error.link:The folder is a link; links are not followed.`);
  if (folder.fault === "missing")
    return invalid($localize`:@@plugins.error.missing:The folder has no manifest.json.`);
  if (folder.fault === "code")
    return invalid(
      $localize`:@@plugins.error.code:main.js is missing, or main.js or styles.css cannot be read.`,
    );
  if (folder.fault !== null || folder.manifest === null)
    return invalid($localize`:@@plugins.error.unreadable:manifest.json cannot be read.`);

  let json: unknown;
  try {
    json = JSON.parse(folder.manifest);
  } catch {
    return invalid($localize`:@@plugins.error.json:manifest.json is not valid JSON.`);
  }
  const parsed = PLUGIN_MANIFEST.safeParse(json);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "")))]
      .filter(Boolean)
      .join(", ");
    return invalid(
      fields
        ? $localize`:@@plugins.error.fields:manifest.json has no valid value for: ${fields}:fields:.`
        : $localize`:@@plugins.error.object:manifest.json is not a JSON object.`,
    );
  }
  const { data } = parsed;
  if (data.id !== id)
    return invalid(
      $localize`:@@plugins.error.id:The id "${data.id}:id:" in manifest.json is not the name of the folder.`,
    );
  return {
    id,
    name: data.name,
    version: data.version,
    error: null,
    enabled: folder.enabled,
    changed: folder.changed,
    sha256: folder.sha256,
  };
}
