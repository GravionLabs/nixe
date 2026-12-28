import { z } from "../zod";

/**
 * The Zod schema of `.nixe/config.json` (#1090). It has the shape of
 * `schemas/vault-config.schema.json`, which the core is tested against; a spec runs both over the
 * same fixtures in `schemas/fixtures/vault-config/`. The rules a schema cannot carry (one role per
 * folder, a path inside the vault) are the core's: the command `validate_vault_config`.
 */

/** The standard folder roles (ADR 0007); every other key of `folders` is an own role. */
export const STANDARD_FOLDER_ROLES = [
  "inbox",
  "journal",
  "templates",
  "attachments",
  "projects",
  "areas",
  "resources",
  "archive",
  "clippings",
  "subjects",
  "sources",
  "exams",
  "teaching",
  "assessments",
  "curricula",
  "classes",
  "links",
] as const;

export const LINK_ARCHIVE_FORMATS = ["html", "screenshot", "pdf"] as const;
export const LINK_COLORS = [
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "violet",
  "pink",
] as const;

export const LINK_FORMATS = ["shortest", "relative", "absolute"] as const;
export const NEW_NOTE_LOCATIONS = ["folder", "current"] as const;

/** A role name: letters, digits, `-` and `_`. */
const ROLE_NAME = /^[\p{L}\p{N}_-]+$/u;

const path = z.string().describe("The vault-relative path.");

/** A path, or an object with `path` and an optional `description`; unknown keys are kept. */
const entry = z.union([
  path,
  z.looseObject({
    path,
    description: z.string().describe("What belongs there.").optional(),
  }),
]);

/** An own role: a path and a description that says what belongs into the folder. */
const ownRole = z.looseObject({
  path,
  description: z.string().min(1).describe("What belongs into the folder."),
});

const standardRoles = Object.fromEntries(
  STANDARD_FOLDER_ROLES.map((role) => [role, entry.optional()]),
) as Record<(typeof STANDARD_FOLDER_ROLES)[number], z.ZodOptional<typeof entry>>;

const folders = z
  .looseObject(standardRoles)
  .superRefine((value, ctx) => {
    for (const [role, item] of Object.entries(value)) {
      if ((STANDARD_FOLDER_ROLES as readonly string[]).includes(role)) continue;
      if (!ROLE_NAME.test(role)) {
        ctx.addIssue({
          code: "custom",
          path: [role],
          message: $localize`:@@vaultConfig.form.nameInvalid:A role name has letters, digits, - and _ only.`,
        });
        continue;
      }
      const parsed = ownRole.safeParse(item);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          ctx.addIssue({ code: "custom", path: [role, ...issue.path], message: issue.message });
        }
      }
    }
  })
  .describe("The folders of the vault by role.");

const files = z
  .record(z.string().regex(ROLE_NAME), entry)
  .describe("Single files of the vault by role.");

const folderSection = z.looseObject({ folder: z.string().optional() });

/** The notes of a day, a week or a month. */
const datedNoteSection = z.looseObject({
  folder: z.string().optional(),
  format: z.string().optional(),
  template: z.string().optional(),
});

export const vaultConfigSchema = z.looseObject({
  schemaVersion: z.number().int().min(1).optional(),
  language: z.string().optional(),
  folders: folders.optional(),
  files: files.optional(),
  newNotes: z
    .looseObject({
      folder: z.string().optional(),
      location: z.enum(NEW_NOTE_LOCATIONS).optional(),
      linkFormat: z.enum(LINK_FORMATS).optional(),
    })
    .optional(),
  attachments: folderSection.optional(),
  templates: folderSection.optional(),
  daily: datedNoteSection.optional(),
  weekly: datedNoteSection.optional(),
  monthly: datedNoteSection.optional(),
  links: z
    .looseObject({
      archive: z.array(z.enum(LINK_ARCHIVE_FORMATS)).optional(),
      colors: z.record(z.string(), z.enum(LINK_COLORS)).optional(),
    })
    .optional(),
  inbox: z.looseObject({ convert: z.boolean().optional() }).optional(),
});

export type VaultConfig = z.infer<typeof vaultConfigSchema>;

/** A fault of the file that the schema cannot carry, as `validate_vault_config` returns it. */
export interface ConfigFault {
  /** The JSON path in the file: `folders.journal`. */
  path: string;
  message: string;
}
