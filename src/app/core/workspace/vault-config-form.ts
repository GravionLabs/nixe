import type { ConfigFault } from "./vault-config-schema";
import { STANDARD_FOLDER_ROLES, vaultConfigSchema } from "./vault-config-schema";
import { parseJson } from "./vault-config-text";

/**
 * The folder roles of `.nixe/config.json` for the form of the config editor (#1094): JSON text in,
 * changed JSON text out. Only the member an edit names is replaced, so the other keys, their order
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

/** The faults of a draft: those of a field of a role, and the rest. */
export interface FormFaults {
  roles: ReadonlyMap<string, RoleFaults>;
  other: string[];
}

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

/** The place of the root object and of `folders`; null when the draft has no such objects. */
function locate(text: string): { root: number; folders: number | null } | null {
  const parsed = parseJson(text);
  if (!parsed.ok || !isObject(parsed.value)) return null;
  const folders = parsed.value["folders"];
  if (folders !== undefined && !isObject(folders)) return null;
  const root = skipSpace(text, 0);
  return { root, folders: member(text, root, "folders")?.valueFrom ?? null };
}

/**
 * The rows of the form: every standard role, then the own roles in the order of the file. Null for
 * a draft the form cannot show: no valid JSON, or `folders` is no object.
 */
export function readRoles(text: string): RoleRow[] | null {
  const at = locate(text);
  if (!at) return null;
  const entries = new Map(
    at.folders === null
      ? []
      : members(text, at.folders).map((m) => [m.key, valueOf(text, m)] as const),
  );
  const row = (role: string): RoleRow => {
    const entry = entries.get(role);
    const object = isObject(entry) ? entry : {};
    const path = typeof entry === "string" ? entry : object["path"];
    const description = object["description"];
    return {
      role,
      standard: isStandard(role),
      set: entries.has(role),
      path: typeof path === "string" ? path : "",
      description: typeof description === "string" ? description : "",
    };
  };
  const own = [...entries.keys()].filter((role) => !isStandard(role));
  return [...STANDARD_FOLDER_ROLES, ...own].map(row);
}

/** Writes the folder of a role. An empty folder of a role without an entry changes nothing. */
export function setRoleFolder(text: string, role: string, path: string): string {
  return edit(text, role, "path", path);
}

/** Writes the description of a role; a path in the short form becomes an object. */
export function setRoleDescription(text: string, role: string, description: string): string {
  return edit(text, role, "description", description);
}

function edit(text: string, role: string, key: "path" | "description", value: string): string {
  const at = locate(text);
  if (!at) return text;
  const json = JSON.stringify(value);
  const found = at.folders === null ? undefined : member(text, at.folders, role);
  if (!found) {
    if (value === "") return text;
    const entry = key === "path" ? json : `{"path": "", "description": ${json}}`;
    if (at.folders !== null) return put(text, at.folders, role, entry);
    return put(text, at.root, "folders", `{${JSON.stringify(role)}: ${entry}}`);
  }
  const entry = valueOf(text, found);
  if (isObject(entry)) {
    if ((entry[key] ?? "") === value) return text;
    return put(text, found.valueFrom, key, json);
  }
  if (key === "path")
    return entry === value ? text : replace(text, found.valueFrom, found.to, json);
  if (value === "") return text;
  const path = typeof entry === "string" ? text.slice(found.valueFrom, found.to) : '""';
  return replace(text, found.valueFrom, found.to, `{"path": ${path}, "description": ${json}}`);
}

export function removeRole(text: string, role: string): string {
  const at = locate(text);
  return at && at.folders !== null ? drop(text, at.folders, role) : text;
}

/**
 * Puts the entry of `role` as `before` has it back into the draft, in front of the role that
 * followed it. A draft that has the role (again) or cannot be edited stays as it is.
 */
export function restoreRole(text: string, before: string, role: string): string {
  const old = locate(before);
  const at = locate(text);
  if (!old || old.folders === null || !at) return text;
  const all = members(before, old.folders);
  const i = all.map((m) => m.key).lastIndexOf(role);
  const found = all[i];
  if (!found) return text;
  const json = before.slice(found.valueFrom, found.to);
  if (at.folders === null) {
    return put(text, at.root, "folders", `{${JSON.stringify(role)}: ${json}}`);
  }
  if (member(text, at.folders, role)) return text;
  const later = new Set(all.slice(i + 1).map((m) => m.key));
  const next = members(text, at.folders).find((m) => later.has(m.key));
  if (!next) return put(text, at.folders, role, json);
  const indent = /\n([ \t]*)$/.exec(text.slice(0, next.from))?.[1];
  const separator = indent === undefined ? ", " : `,\n${indent}`;
  return replace(text, next.from, next.from, `${JSON.stringify(role)}: ${json}${separator}`);
}

/** Removes the entry of a standard role that holds nothing: no folder, no other key. */
export function dropEmptyRole(text: string, role: string): string {
  const at = locate(text);
  if (!at || at.folders === null || !isStandard(role)) return text;
  const found = member(text, at.folders, role);
  if (!found) return text;
  const entry = valueOf(text, found);
  const empty = isObject(entry)
    ? Object.entries(entry).every(([k, v]) => (k === "path" || k === "description") && v === "")
    : entry === "";
  return empty ? removeRole(text, role) : text;
}

/** Why `name` cannot be added as an own role; null when it can. */
export function roleNameFault(text: string, name: string): "invalid" | "taken" | null {
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) return "invalid";
  return readRoles(text)?.some((r) => r.role === name) ? "taken" : null;
}

/** Adds an own role without folder and description yet; both are asked for by their faults. */
export function addRole(text: string, name: string): string {
  const at = locate(text);
  if (!at || roleNameFault(text, name)) return text;
  const entry = '{"path": "", "description": ""}';
  if (at.folders !== null) return put(text, at.folders, name, entry);
  return put(text, at.root, "folders", `{${JSON.stringify(name)}: ${entry}}`);
}

/**
 * The faults of the schema and of the core (`validate_vault_config`) at the field they belong to.
 * `needsDescription` is the text for an own role without one.
 */
export function formFaults(
  text: string,
  core: readonly ConfigFault[],
  needsDescription: string,
): FormFaults {
  const roles = new Map<string, RoleFaults>();
  const other: string[] = [];
  const rows = readRoles(text);
  const parsed = parseJson(text);
  if (!rows || !parsed.ok) return { roles, other };
  const add = (role: string, field: keyof RoleFaults, message: string): void => {
    const faults = roles.get(role) ?? {};
    faults[field] ??= message;
    roles.set(role, faults);
  };
  const undescribed = new Set(
    rows.filter((r) => !r.standard && !r.description.trim()).map((r) => r.role),
  );
  for (const role of undescribed) add(role, "description", needsDescription);
  const known = new Set(rows.filter((r) => r.set).map((r) => r.role));
  const checked = vaultConfigSchema.safeParse(parsed.value);
  for (const issue of checked.success ? [] : checked.error.issues) {
    const [section, role, key] = issue.path.map(String);
    if (section !== "folders" || role === undefined || !known.has(role)) {
      other.push(`${issue.path.map(String).join(".")}: ${issue.message}`);
    } else if (!undescribed.has(role) || key === "path") {
      add(role, key === "description" ? "description" : "folder", issue.message);
    }
  }
  for (const fault of core) {
    if (fault.path === "$") continue;
    const role = fault.path.startsWith("folders.") ? fault.path.slice("folders.".length) : null;
    if (role !== null && known.has(role)) add(role, "folder", fault.message);
    else other.push(`${fault.path}: ${fault.message}`);
  }
  return { roles, other };
}
