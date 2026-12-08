import type { ConfigFault } from "./vault-config-schema";
import { STANDARD_FOLDER_ROLES, vaultConfigSchema } from "./vault-config-schema";
import { parseJson } from "./vault-config-text";

/**
 * `.nixe/config.json` for the form of the config editor: its folder roles (#1094), file roles and
 * the fields of language, new notes, templates and daily notes (#1240). JSON text in, changed JSON
 * text out. Only the member an edit names is replaced, so the other keys, their order
 * and their values stay as they are written. No framework.
 */

export interface RoleRow {
  role: string;
  standard: boolean;
  /** The file has an entry for the role; a standard role without one is shown empty. */
  set: boolean;
  path: string;
  description: string;
}

export interface RoleFaults {
  folder?: string;
  description?: string;
}

export interface FileRow {
  role: string;
  path: string;
  description: string;
}

export interface FileFaults {
  file?: string;
  description?: string;
}

/** The single fields of the form, each by its place in the file. */
const FIELDS = [
  "language",
  "newNotes.folder",
  "templates.folder",
  "daily.folder",
  "daily.format",
  "daily.template",
] as const;

export type ConfigField = (typeof FIELDS)[number];

/** The faults of a draft: those of a field of a role, those of a single field, and the rest. */
export interface FormFaults {
  roles: ReadonlyMap<string, RoleFaults>;
  files: ReadonlyMap<string, FileFaults>;
  fields: Partial<Record<ConfigField, string>>;
  other: string[];
}

type Section = "folders" | "files";

/** The members of the root that the form needs to be objects. */
const SECTIONS = ["folders", "files", "newNotes", "templates", "daily"] as const;

const isField = (path: string): path is ConfigField => (FIELDS as readonly string[]).includes(path);

const isStandard = (role: string): boolean =>
  (STANDARD_FOLDER_ROLES as readonly string[]).includes(role);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A member of an object in the text: where its key starts and where its value is. */
interface Member {
  key: string;
  from: number;
  valueFrom: number;
  to: number;
}

// The scanners below only run over text that `parseJson` accepted.
function skipSpace(text: string, i: number): number {
  while (i < text.length && " \t\r\n".includes(text.charAt(i))) i++;
  return i;
}

function skipString(text: string, i: number): number {
  for (i++; text.charAt(i) !== '"'; i++) if (text.charAt(i) === "\\") i++;
  return i + 1;
}

function skipValue(text: string, i: number): number {
  let depth = 0;
  do {
    const c = text.charAt(i);
    if (c === '"') i = skipString(text, i);
    else if (c === "{" || c === "[") [depth, i] = [depth + 1, i + 1];
    else if (c === "}" || c === "]") [depth, i] = [depth - 1, i + 1];
    else if (depth > 0) i++;
    else while (i < text.length && !",}] \t\r\n".includes(text.charAt(i))) i++;
  } while (depth > 0);
  return i;
}

/** The members of the object that opens at `open`, in the order of the text. */
function members(text: string, open: number): Member[] {
  const out: Member[] = [];
  let i = skipSpace(text, open + 1);
  while (text.charAt(i) === '"') {
    const from = i;
    const keyEnd = skipString(text, i);
    const valueFrom = skipSpace(text, skipSpace(text, keyEnd) + 1);
    const to = skipValue(text, valueFrom);
    out.push({ key: JSON.parse(text.slice(from, keyEnd)) as string, from, valueFrom, to });
    i = skipSpace(text, to);
    if (text.charAt(i) === ",") i = skipSpace(text, i + 1);
  }
  return out;
}

/** The member `key` of the object at `open`; of a key written twice the last one counts. */
function member(text: string, open: number, key: string): Member | undefined {
  return members(text, open)
    .reverse()
    .find((m) => m.key === key);
}

const valueOf = (text: string, m: Member): unknown =>
  JSON.parse(text.slice(m.valueFrom, m.to)) as unknown;

const replace = (text: string, from: number, to: number, by: string): string =>
  text.slice(0, from) + by + text.slice(to);

/** Sets the member `key` of the object at `open` to the JSON `json`; a new one goes last. */
function put(text: string, open: number, key: string, json: string): string {
  const found = member(text, open, key);
  if (found) return replace(text, found.valueFrom, found.to, json);
  const entry = `${JSON.stringify(key)}: ${json}`;
  const last = members(text, open).at(-1);
  if (!last) return replace(text, open + 1, skipSpace(text, open + 1), entry);
  // On a line of its own when the one before is, with the same indent.
  const indent = /\n([ \t]*)$/.exec(text.slice(0, last.from))?.[1];
  const separator = indent === undefined ? ", " : `,\n${indent}`;
  return replace(text, last.to, last.to, separator + entry);
}

/** Removes every member `key` of the object at `open`, with its comma. */
function drop(text: string, open: number, key: string): string {
  for (;;) {
    const all = members(text, open);
    const i = all.findIndex((m) => m.key === key);
    const found = all[i];
    if (!found) return text;
    const next = all[i + 1];
    const before = all[i - 1];
    if (next) text = replace(text, found.from, next.from, "");
    else if (before) text = replace(text, before.to, found.to, "");
    else text = replace(text, open + 1, skipSpace(text, found.to), "");
  }
}

/** The place of the root object; null when the draft or one of its sections is no object. */
function locate(text: string): number | null {
  const parsed = parseJson(text);
  if (!parsed.ok || !isObject(parsed.value)) return null;
  const json = parsed.value;
  if (SECTIONS.some((name) => json[name] !== undefined && !isObject(json[name]))) return null;
  return skipSpace(text, 0);
}

/** Where the object of a section opens; null when the file has none. */
const sectionAt = (text: string, root: number, name: string): number | null =>
  member(text, root, name)?.valueFrom ?? null;

/** The entries of a section by role, in the order of the file. */
function entriesOf(text: string, root: number, name: Section): Map<string, unknown> {
  const open = sectionAt(text, root, name);
  return new Map(
    open === null ? [] : members(text, open).map((m) => [m.key, valueOf(text, m)] as const),
  );
}

/** Path and description of an entry in either form. */
function parts(entry: unknown): { path: string; description: string } {
  const object = isObject(entry) ? entry : {};
  const path = typeof entry === "string" ? entry : object["path"];
  const description = object["description"];
  return {
    path: typeof path === "string" ? path : "",
    description: typeof description === "string" ? description : "",
  };
}

/**
 * The rows of the form: every standard role, then the own roles in the order of the file. Null for
 * a draft the form cannot show: no valid JSON, or a section is no object.
 */
export function readRoles(text: string): RoleRow[] | null {
  const root = locate(text);
  if (root === null) return null;
  const entries = entriesOf(text, root, "folders");
  const row = (role: string): RoleRow => ({
    role,
    standard: isStandard(role),
    set: entries.has(role),
    ...parts(entries.get(role)),
  });
  const own = [...entries.keys()].filter((role) => !isStandard(role));
  return [...STANDARD_FOLDER_ROLES, ...own].map(row);
}

/** The file roles in the order of the file; none for a draft the form cannot show. */
export function readFiles(text: string): FileRow[] {
  const root = locate(text);
  if (root === null) return [];
  return [...entriesOf(text, root, "files")].map(([role, entry]) => ({ role, ...parts(entry) }));
}

/** The values of the single fields; empty where the file has no text there. */
export function readFields(text: string): Record<ConfigField, string> {
  const parsed = parseJson(text);
  const at = (field: ConfigField): string => {
    let value: unknown = parsed.ok ? parsed.value : undefined;
    for (const key of field.split(".")) value = isObject(value) ? value[key] : undefined;
    return typeof value === "string" ? value : "";
  };
  return Object.fromEntries(FIELDS.map((f) => [f, at(f)])) as Record<ConfigField, string>;
}

/**
 * Writes a single field. An empty value removes its key, and a section that becomes empty with it;
 * the other keys of the section stay.
 */
export function setField(text: string, field: ConfigField, value: string): string {
  const root = locate(text);
  if (root === null) return text;
  const [first = "", key] = field.split(".");
  const json = JSON.stringify(value);
  if (key === undefined) {
    if (value === "") return drop(text, root, first);
    return readFields(text)[field] === value ? text : put(text, root, first, json);
  }
  const open = sectionAt(text, root, first);
  if (value === "") {
    if (open === null || !member(text, open, key)) return text;
    return dropEmptySection(drop(text, open, key), first);
  }
  if (open === null) return put(text, root, first, `{${JSON.stringify(key)}: ${json}}`);
  return readFields(text)[field] === value ? text : put(text, open, key, json);
}

function dropEmptySection(text: string, name: string): string {
  const root = skipSpace(text, 0);
  const open = sectionAt(text, root, name);
  return open !== null && members(text, open).length === 0 ? drop(text, root, name) : text;
}

/** Writes the folder of a role. An empty folder of a role without an entry changes nothing. */
export function setRoleFolder(text: string, role: string, path: string): string {
  return edit(text, "folders", role, "path", path);
}

/** Writes the description of a role; a path in the short form becomes an object. */
export function setRoleDescription(text: string, role: string, description: string): string {
  return edit(text, "folders", role, "description", description);
}

/** Writes the file of a file role. */
export function setFilePath(text: string, role: string, path: string): string {
  return edit(text, "files", role, "path", path);
}

/** Writes the description of a file role; an empty one removes the key. */
export function setFileDescription(text: string, role: string, description: string): string {
  return edit(text, "files", role, "description", description);
}

function edit(
  text: string,
  section: Section,
  role: string,
  key: "path" | "description",
  value: string,
): string {
  const root = locate(text);
  if (root === null) return text;
  const open = sectionAt(text, root, section);
  const json = JSON.stringify(value);
  const found = open === null ? undefined : member(text, open, role);
  if (!found) {
    if (value === "") return text;
    const entry = key === "path" ? json : `{"path": "", "description": ${json}}`;
    if (open !== null) return put(text, open, role, entry);
    return put(text, root, section, `{${JSON.stringify(role)}: ${entry}}`);
  }
  const entry = valueOf(text, found);
  if (isObject(entry)) {
    if ((entry[key] ?? "") === value) return text;
    if (section === "files" && key === "description" && value === "") {
      return drop(text, found.valueFrom, key);
    }
    return put(text, found.valueFrom, key, json);
  }
  if (key === "path")
    return entry === value ? text : replace(text, found.valueFrom, found.to, json);
  if (value === "") return text;
  const path = typeof entry === "string" ? text.slice(found.valueFrom, found.to) : '""';
  return replace(text, found.valueFrom, found.to, `{"path": ${path}, "description": ${json}}`);
}

export function removeRole(text: string, role: string): string {
  return remove(text, "folders", role);
}

/** Removes a file role, and `files` with the last one. */
export function removeFile(text: string, role: string): string {
  const next = remove(text, "files", role);
  return next === text ? text : dropEmptySection(next, "files");
}

function remove(text: string, section: Section, role: string): string {
  const root = locate(text);
  const open = root === null ? null : sectionAt(text, root, section);
  return open === null ? text : drop(text, open, role);
}

/**
 * Puts the entry of `role` as `before` has it back into the draft, in front of the role that
 * followed it. A draft that has the role (again) or cannot be edited stays as it is.
 */
export function restoreRole(text: string, before: string, role: string): string {
  return restore(text, before, "folders", role);
}

export function restoreFile(text: string, before: string, role: string): string {
  return restore(text, before, "files", role);
}

function restore(text: string, before: string, section: Section, role: string): string {
  const oldRoot = locate(before);
  const root = locate(text);
  if (oldRoot === null || root === null) return text;
  const old = member(before, oldRoot, section);
  if (!old) return text;
  const all = members(before, old.valueFrom);
  const i = all.map((m) => m.key).lastIndexOf(role);
  const found = all[i];
  if (!found) return text;
  const json = before.slice(found.valueFrom, found.to);
  const open = sectionAt(text, root, section);
  if (open === null) {
    // The section went with its last role: it comes back as it was written.
    const whole =
      all.length === 1 ? before.slice(old.valueFrom, old.to) : `{${JSON.stringify(role)}: ${json}}`;
    const top = members(before, oldRoot);
    return insert(
      text,
      root,
      section,
      whole,
      top.slice(top.findIndex((m) => m.key === section) + 1),
    );
  }
  if (member(text, open, role)) return text;
  return insert(text, open, role, json, all.slice(i + 1));
}

/** Adds the member in front of the first one that is in `followers`, else last. */
function insert(
  text: string,
  open: number,
  key: string,
  json: string,
  followers: readonly Member[],
): string {
  const later = new Set(followers.map((m) => m.key));
  const next = members(text, open).find((m) => later.has(m.key));
  if (!next) return put(text, open, key, json);
  const indent = /\n([ \t]*)$/.exec(text.slice(0, next.from))?.[1];
  const separator = indent === undefined ? ", " : `,\n${indent}`;
  return replace(text, next.from, next.from, `${JSON.stringify(key)}: ${json}${separator}`);
}

/** Removes the entry of a standard role that holds nothing: no folder, no other key. */
export function dropEmptyRole(text: string, role: string): string {
  const root = locate(text);
  const open = root === null ? null : sectionAt(text, root, "folders");
  if (open === null || !isStandard(role)) return text;
  const found = member(text, open, role);
  if (!found) return text;
  const entry = valueOf(text, found);
  const empty = isObject(entry)
    ? Object.entries(entry).every(([k, v]) => (k === "path" || k === "description") && v === "")
    : entry === "";
  return empty ? removeRole(text, role) : text;
}

/** Why `name` cannot be added as an own role; null when it can. */
export function roleNameFault(text: string, name: string): "invalid" | "taken" | null {
  return nameFault(readRoles(text) ?? [], name);
}

/** Why `name` cannot be added as a file role; null when it can. */
export function fileNameFault(text: string, name: string): "invalid" | "taken" | null {
  return nameFault(readFiles(text), name);
}

function nameFault(rows: readonly { role: string }[], name: string): "invalid" | "taken" | null {
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) return "invalid";
  return rows.some((r) => r.role === name) ? "taken" : null;
}

/** Adds an own role without folder and description yet; both are asked for by their faults. */
export function addRole(text: string, name: string): string {
  if (roleNameFault(text, name)) return text;
  return add(text, "folders", name, '{"path": "", "description": ""}');
}

/** Adds a file role without a file yet; its fault asks for it. */
export function addFile(text: string, name: string): string {
  if (fileNameFault(text, name)) return text;
  return add(text, "files", name, '{"path": ""}');
}

function add(text: string, section: Section, name: string, entry: string): string {
  const root = locate(text);
  if (root === null) return text;
  const open = sectionAt(text, root, section);
  if (open !== null) return put(text, open, name, entry);
  return put(text, root, section, `{${JSON.stringify(name)}: ${entry}}`);
}

/**
 * The faults of the schema and of the core (`validate_vault_config`) at the field they belong to.
 * `needsDescription` is the text for an own role without one, `needsFile` for a file role without
 * a file.
 */
export function formFaults(
  text: string,
  core: readonly ConfigFault[],
  needsDescription: string,
  needsFile: string,
): FormFaults {
  const roles = new Map<string, RoleFaults>();
  const files = new Map<string, FileFaults>();
  const fields: FormFaults["fields"] = {};
  const other: string[] = [];
  const rows = readRoles(text);
  const parsed = parseJson(text);
  if (!rows || !parsed.ok) return { roles, files, fields, other };
  const addTo = <T extends object>(
    map: Map<string, T>,
    role: string,
    field: keyof T,
    message: string,
  ): void => {
    const faults = map.get(role) ?? ({} as T);
    faults[field] ??= message as T[keyof T];
    map.set(role, faults);
  };
  const undescribed = new Set(
    rows.filter((r) => !r.standard && !r.description.trim()).map((r) => r.role),
  );
  for (const role of undescribed) addTo(roles, role, "description", needsDescription);
  const known = new Set(rows.filter((r) => r.set).map((r) => r.role));
  const fileRows = readFiles(text);
  for (const row of fileRows) if (!row.path.trim()) addTo(files, row.role, "file", needsFile);
  const knownFiles = new Set(fileRows.map((r) => r.role));
  const checked = vaultConfigSchema.safeParse(parsed.value);
  for (const issue of checked.success ? [] : checked.error.issues) {
    const path = issue.path.map(String);
    const [section, role, key] = path;
    const at = path.join(".");
    if (isField(at)) {
      fields[at] ??= issue.message;
    } else if (section === "files" && role !== undefined && knownFiles.has(role)) {
      addTo(files, role, key === "description" ? "description" : "file", issue.message);
    } else if (section !== "folders" || role === undefined || !known.has(role)) {
      other.push(`${at}: ${issue.message}`);
    } else if (!undescribed.has(role) || key === "path") {
      addTo(roles, role, key === "description" ? "description" : "folder", issue.message);
    }
  }
  for (const fault of core) {
    if (fault.path === "$") continue;
    const [section, ...rest] = fault.path.split(".");
    const role = rest.join(".");
    if (isField(fault.path)) fields[fault.path] ??= fault.message;
    else if (section === "folders" && known.has(role)) {
      addTo(roles, role, "folder", fault.message);
    } else if (section === "files" && knownFiles.has(role)) {
      addTo(files, role, "file", fault.message);
    } else other.push(`${fault.path}: ${fault.message}`);
  }
  return { roles, files, fields, other };
}
