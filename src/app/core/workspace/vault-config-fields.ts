/**
 * The single fields and the sections of `.nixe/config.json` that the form of the config editor
 * shows (#1240, #2112). Data only: `vault-config-form.ts` reads and writes them by their path.
 */

/** The single fields of the form, each by its place in the file. */
export const FIELDS = [
  "language",
  "newNotes.folder",
  "templates.folder",
  "daily.folder",
  "daily.format",
  "daily.template",
  "weekly.folder",
  "weekly.format",
  "weekly.template",
  "monthly.folder",
  "monthly.format",
  "monthly.template",
] as const;

export type ConfigField = (typeof FIELDS)[number];

/** The members of the root that the form needs to be objects. */
export const SECTIONS = [
  "folders",
  "files",
  "newNotes",
  "templates",
  "daily",
  "weekly",
  "monthly",
] as const;
