import { parse, stringify } from "yaml";

/** What a base asks of a note that is created from it (#1019). */
export interface NewNotePlan {
  /** The folder of a `file.inFolder("…")` condition, relative to the vault; null without one. */
  folder: string | null;
  /** The frontmatter the equality conditions and `file.hasTag` ask for. */
  properties: Record<string, unknown>;
  /** A condition could not be turned into a value: the note may not show in the base. */
  partial: boolean;
}

const EMPTY: NewNotePlan = { folder: null, properties: {}, partial: false };

/** A string, number or boolean literal of an expression; undefined for anything else. */
function literal(text: string): string | number | boolean | undefined {
  const quoted = /^"((?:[^"\\]|\\.)*)"$|^'((?:[^'\\]|\\.)*)'$/su.exec(text);
  if (quoted) return (quoted[1] ?? quoted[2] ?? "").replace(/\\(.)/gu, "$1");
  if (text === "true") return true;
  if (text === "false") return false;
  return /^-?\d+(\.\d+)?$/u.test(text) ? Number(text) : undefined;
}

/** The string arguments of a call such as `"a", "b"`; null when one is not a string. */
function stringArguments(text: string): string[] | null {
  const parts = text.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,\s][^,]*/gu) ?? [];
  const values = parts.map((p) => literal(p.trim()));
  return values.length && values.every((v) => typeof v === "string") ? (values as string[]) : null;
}

/** The property a name refers to: `note.status` is `status`; `file.*` and the like are none. */
function propertyName(name: string): string | null {
  const bare = name.replace(/^note\./u, "");
  return /^[\p{L}\p{N}_ -]+$/u.test(bare) && !/^(file|formula|this)\./u.test(name) ? bare : null;
}

function apply(plan: NewNotePlan, condition: unknown): void {
  if (typeof condition === "string") return applyText(plan, condition.trim());
  const group =
    condition && typeof condition === "object" ? (condition as Record<string, unknown>) : {};
  if (Array.isArray(group["and"]) && Object.keys(group).length === 1) {
    for (const part of group["and"] as unknown[]) apply(plan, part);
    return;
  }
  // `or`, `not` and anything unknown cannot be turned into a value.
  plan.partial = true;
}

function applyText(plan: NewNotePlan, text: string): void {
  const call = /^file\.(inFolder|hasTag)\((.*)\)$/su.exec(text);
  if (call) {
    const args = stringArguments(call[2]!);
    if (!args) {
      plan.partial = true;
    } else if (call[1] === "inFolder") {
      const folder = args[0]!.replace(/^\/+|\/+$/gu, "");
      if (args.length === 1 && plan.folder === null) plan.folder = folder;
      else if (plan.folder !== folder) plan.partial = true;
    } else {
      // hasTag matches any of its tags: the first one is enough, and the others are left out.
      const tag = args[0]!.replace(/^#/u, "");
      const tags = Array.isArray(plan.properties["tags"])
        ? (plan.properties["tags"] as string[])
        : [];
      if (!tags.includes(tag)) tags.push(tag);
      plan.properties["tags"] = tags;
      if (args.length > 1) plan.partial = true;
    }
    return;
  }
  const equal = /^(.+?)\s*==\s*(.+)$/su.exec(text);
  const name = equal ? propertyName(equal[1]!.trim()) : null;
  const value = equal ? literal(equal[2]!.trim()) : undefined;
  if (name === null || value === undefined) {
    plan.partial = true;
  } else if (Object.hasOwn(plan.properties, name) && plan.properties[name] !== value) {
    plan.partial = true;
  } else {
    plan.properties[name] = value;
  }
}

/**
 * The folder and frontmatter of a note that matches the filters of the base and of its view
 * `view` (an index into `views`; null for none). Only conditions that join with `and` become
 * values; anything else sets `partial`. Invalid YAML asks for nothing.
 */
export function newNotePlan(source: string, view: number | null): NewNotePlan {
  let doc: unknown;
  try {
    doc = parse(source);
  } catch {
    return { ...EMPTY, properties: {} };
  }
  if (!doc || typeof doc !== "object") return { ...EMPTY, properties: {} };
  const root = doc as { filters?: unknown; views?: unknown };
  const plan: NewNotePlan = { folder: null, properties: {}, partial: false };
  if (root.filters !== undefined) apply(plan, root.filters);
  const shown = view !== null && Array.isArray(root.views) ? root.views[view] : null;
  const filters =
    shown && typeof shown === "object" ? (shown as { filters?: unknown }).filters : undefined;
  if (filters !== undefined) apply(plan, filters);
  return plan;
}

/** The text of the new note: its frontmatter, empty without properties. */
export function newNoteText(properties: Record<string, unknown>): string {
  return Object.keys(properties).length ? `---\n${stringify(properties)}---\n` : "";
}
