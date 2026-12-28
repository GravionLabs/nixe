import type { ConfigFault } from "./vault-config-schema";
import {
  LINK_ARCHIVE_FORMATS,
  LINK_COLORS,
  LINK_FORMATS,
  NEW_NOTE_LOCATIONS,
  STANDARD_FOLDER_ROLES,
  vaultConfigSchema,
} from "./vault-config-schema";

/**
 * The text of `.nixe/config.json` in the editor of the app (#1091): a JSON reader that knows where
 * each part is, the diagnostics that put a fault at its place, and the completion. No framework.
 */

/** A range of the text: the key and the value of a member, or the whole text for the root. */
export interface Span {
  from: number;
  to: number;
}

export type ParsedJson =
  | { ok: true; value: unknown; spans: ReadonlyMap<string, Span> }
  | { ok: false; message: string; at: Span };

/** A fault at its place; `error` blocks the save. */
export interface ConfigDiagnostic extends Span {
  severity: "error" | "warning";
  message: string;
}

class Fail extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
  }
}

/** The key of a path in the span map: `folders.journal`; the root is the empty string. */
const keyOf = (path: readonly (string | number)[]): string => path.join(".");

/**
 * Reads `text` as JSON (no comments, no trailing commas) and notes the span of every object member
 * and array item by its path. A fault is reported with the place where the reader stopped.
 */
export function parseJson(text: string): ParsedJson {
  let i = 0;
  const spans = new Map<string, Span>();
  const space = (): void => {
    while (i < text.length && " \t\r\n".includes(text[i] as string)) i++;
  };
  const found = (): string => (i >= text.length ? "the end of the file" : `"${text[i]}"`);
  const string = (): string => {
    const start = i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\n") throw new Fail("A text is not closed before the line ends.", start);
      i += text[i] === "\\" ? 2 : 1;
    }
    if (i >= text.length) throw new Fail("A text is not closed.", start);
    i++;
    try {
      return JSON.parse(text.slice(start, i)) as string;
    } catch {
      throw new Fail("The text has a wrong escape sequence.", start);
    }
  };
  const value = (path: (string | number)[]): unknown => {
    space();
    const c = text[i];
    if (c === "{") {
      i++;
      const object: Record<string, unknown> = {};
      space();
      if (text[i] === "}") {
        i++;
        return object;
      }
      for (;;) {
        space();
        if (text[i] !== '"') throw new Fail(`Expected a key in quotes, found ${found()}.`, i);
        const from = i;
        const key = string();
        space();
        if (text[i] !== ":") throw new Fail(`Expected ":" after the key, found ${found()}.`, i);
        i++;
        const member = [...path, key];
        const entry = value(member);
        spans.set(keyOf(member), { from, to: i });
        Object.defineProperty(object, key, {
          value: entry,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        space();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return object;
        }
        throw new Fail(`Expected "," or "}", found ${found()}. A comma may be missing.`, i);
      }
    }
    if (c === "[") {
      i++;
      const list: unknown[] = [];
      space();
      if (text[i] === "]") {
        i++;
        return list;
      }
      for (;;) {
        space();
        const from = i;
        const item = value([...path, list.length]);
        spans.set(keyOf([...path, list.length]), { from, to: i });
        list.push(item);
        space();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return list;
        }
        throw new Fail(`Expected "," or "]", found ${found()}. A comma may be missing.`, i);
      }
    }
    if (c === '"') return string();
    const word = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
      text.slice(i, i + 40),
    );
    if (!word) throw new Fail(`Expected a value, found ${found()}.`, i);
    i += word[0].length;
    return JSON.parse(word[0]) as unknown;
  };
  try {
    const parsed = value([]);
    space();
    if (i < text.length) throw new Fail(`Unexpected ${found()} after the end of the value.`, i);
    spans.set("", { from: 0, to: text.length });
    return { ok: true, value: parsed, spans };
  } catch (err) {
    if (!(err instanceof Fail)) throw err;
    return {
      ok: false,
      message: err.message,
      at: { from: Math.min(err.at, text.length), to: Math.min(err.at + 1, text.length) },
    };
  }
}

/** The span of `path` or, when the file has no such part, of its nearest parent. */
function spanOf(spans: ReadonlyMap<string, Span>, path: readonly (string | number)[]): Span {
  for (let n = path.length; n >= 0; n--) {
    const span = spans.get(keyOf(path.slice(0, n)));
    if (span) return span;
  }
  return { from: 0, to: 0 };
}

/**
 * The faults of `text`: the JSON syntax; else the schema (unknown type, a missing description of
 * an own role) and `faults`, the rules of the core (`validate_vault_config`). A syntax fault hides
 * the rest, which needs a reading of the text.
 */
export function configDiagnostics(
  text: string,
  faults: readonly ConfigFault[] = [],
): ConfigDiagnostic[] {
  const parsed = parseJson(text);
  if (!parsed.ok) return [{ ...parsed.at, severity: "error", message: parsed.message }];
  const out: ConfigDiagnostic[] = [];
  const checked = vaultConfigSchema.safeParse(parsed.value);
  if (!checked.success) {
    for (const issue of checked.error.issues) {
      const path = issue.path.map((p) => (typeof p === "symbol" ? String(p) : p));
      out.push({ ...spanOf(parsed.spans, path), severity: "error", message: issue.message });
    }
  }
  for (const fault of faults) {
    // The core says `$` for what is no JSON object; the schema has said so already.
    if (fault.path === "$") {
      if (checked.success)
        out.push({ ...spanOf(parsed.spans, []), severity: "error", message: fault.message });
      continue;
    }
    out.push({
      ...spanOf(parsed.spans, fault.path.split(".")),
      severity: "error",
      message: fault.message,
    });
  }
  return out.sort((a, b) => a.from - b.from);
}

/**
 * The faults of the text of a profile manifest (#1243): the JSON syntax, else `faults` of the core
 * (`vault_profile_validate`), which checks the schema too. A syntax fault hides the rest.
 */
export function manifestDiagnostics(
  text: string,
  faults: readonly ConfigFault[] = [],
): ConfigDiagnostic[] {
  const parsed = parseJson(text);
  if (!parsed.ok) return [{ ...parsed.at, severity: "error", message: parsed.message }];
  return faults
    .map((fault): ConfigDiagnostic => ({
      ...spanOf(parsed.spans, fault.path === "$" ? [] : fault.path.split(".")),
      severity: "error",
      message: fault.message,
    }))
    .sort((a, b) => a.from - b.from);
}

/** The line and the message of the first error, for the line below the editor and a refused save. */
export function firstFault(
  text: string,
  diagnostics: readonly ConfigDiagnostic[],
): { line: number; message: string } | null {
  const first = diagnostics.find((d) => d.severity === "error");
  if (!first) return null;
  return { line: text.slice(0, first.from).split("\n").length, message: first.message };
}

const DATED_NOTE_KEYS = ["folder", "format", "template"];
/** What a place of the file can hold: the keys of an object or the values of an array. */
const KEYS: Record<string, readonly string[]> = {
  "": [
    "schemaVersion",
    "language",
    "folders",
    "files",
    "newNotes",
    "attachments",
    "templates",
    "daily",
    "weekly",
    "monthly",
    "links",
    "inbox",
  ],
  folders: STANDARD_FOLDER_ROLES,
  newNotes: ["folder", "location", "linkFormat"],
  attachments: ["folder"],
  templates: ["folder"],
  daily: DATED_NOTE_KEYS,
  weekly: DATED_NOTE_KEYS,
  monthly: DATED_NOTE_KEYS,
  links: ["archive", "colors"],
  inbox: ["convert"],
};
const ROLE_KEYS = ["path", "description"];
const VALUES: Record<string, readonly string[]> = {
  "links.archive": LINK_ARCHIVE_FORMATS,
  "newNotes.location": NEW_NOTE_LOCATIONS,
  "newNotes.linkFormat": LINK_FORMATS,
};

/** Where the cursor is: the container it is in and whether it types a key or a value. */
export interface Place {
  /** The keys from the root to the container the cursor is in. */
  path: string[];
  kind: "key" | "value";
  /** The start of the text the cursor is in (after the opening quote). */
  from: number;
  /** The key of the value (`links.colors.<collection>`), when `kind` is `value` in an object. */
  member?: string;
}

/** A tolerant scan to the cursor: the text may not be valid while it is typed. */
export function placeAt(text: string, pos: number): Place | null {
  interface Frame {
    array: boolean;
    key?: string;
    expectKey: boolean;
    pending?: string;
  }
  const stack: Frame[] = [];
  let quote = -1;
  for (let i = 0; i < pos; i++) {
    const c = text[i] as string;
    const top = stack[stack.length - 1];
    if (quote >= 0) {
      if (c === "\\") i++;
      else if (c === '"') {
        if (top && !top.array && top.expectKey) top.pending = text.slice(quote + 1, i);
        quote = -1;
      }
      continue;
    }
    if (c === '"') quote = i;
    else if (c === "{") stack.push({ array: false, expectKey: true });
    else if (c === "[") stack.push({ array: true, expectKey: false });
    else if (c === "}" || c === "]") stack.pop();
    else if (c === ":" && top && !top.array) {
      top.key = top.pending;
      top.expectKey = false;
    } else if (c === "," && top && !top.array) {
      top.expectKey = true;
      top.key = undefined;
    }
  }
  const top = stack[stack.length - 1];
  if (quote < 0 || !top) return null;
  const path = stack
    .slice(0, -1)
    .map((f) => f.key)
    .filter((k): k is string => k !== undefined);
  if (top.array) {
    return path.length === 0 ? null : { path, kind: "value", from: quote + 1 };
  }
  if (top.expectKey) return { path, kind: "key", from: quote + 1 };
  return top.key === undefined ? null : { path, kind: "value", from: quote + 1, member: top.key };
}

/** The names that fit at `pos`, with the start of the word they replace; null where nothing fits. */
export function configCompletions(
  text: string,
  pos: number,
): { from: number; options: string[] } | null {
  const place = placeAt(text, pos);
  if (!place) return null;
  const at = place.path.join(".");
  if (place.kind === "key") {
    const inRole =
      (place.path[0] === "folders" || place.path[0] === "files") && place.path.length === 2;
    const options = inRole ? ROLE_KEYS : KEYS[at];
    return options ? { from: place.from, options: [...options] } : null;
  }
  if (at === "links.colors") return { from: place.from, options: [...LINK_COLORS] };
  // A value of a list is found by the list, the value of a member by the member.
  const options = VALUES[place.member === undefined ? at : `${at}.${place.member}`];
  return options ? { from: place.from, options: [...options] } : null;
}
