import {
  Document,
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  stringify,
  visit,
  type Pair,
  type YAMLSeq,
} from "yaml";

/** One change of the properties panel, applied to the note text. */
export type PropertyEdit =
  | { kind: "set"; key: string; value: unknown }
  | { kind: "rename"; from: string; to: string }
  | { kind: "remove"; key: string }
  /** One place up (-1) or down (1) among the properties. */
  | { kind: "move"; key: string; direction: -1 | 1 };

interface Block {
  /** Offset of the first character after the opening fence line. */
  start: number;
  /** Offset of the closing fence line. */
  end: number;
}

const FENCE = /^---[ \t]*$/;

/** Offsets of the YAML between the fences; null when the note has no frontmatter. */
function locate(text: string): Block | null {
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let offset = bom;
  let first = true;
  let start = 0;
  while (offset <= text.length) {
    const nl = text.indexOf("\n", offset);
    const lineEnd = nl < 0 ? text.length : nl;
    const line = text.slice(offset, lineEnd).replace(/\r$/, "");
    if (first) {
      if (!FENCE.test(line)) return null;
      start = nl < 0 ? text.length : nl + 1;
      first = false;
    } else if (FENCE.test(line) || line === "...") {
      return { start, end: offset };
    }
    if (nl < 0) return null;
    offset = nl + 1;
  }
  return null;
}

/** The key as the parsed frontmatter names it, also for a number (`2024:`). */
const keyOf = (pair: Pair): string | null => {
  const value = isScalar(pair.key) ? pair.key.value : null;
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : null;
};

/** A block value's range ends after its last newline; the content ends before it. */
function lineContentEnd(yamlText: string, end: number): number {
  let e = end;
  if (yamlText[e - 1] === "\n") e--;
  if (yamlText[e - 1] === "\r") e--;
  return e;
}

/** Replacing or removing an anchored value would leave its aliases without a target. */
function guardAnchor(pair: Pair, yamlText: string): void {
  const anchor = (pair.value as { anchor?: string } | null)?.anchor;
  if (anchor && yamlText.includes(`*${anchor}`)) {
    throw new Error(
      `The value of "${String(keyOf(pair))}" is referenced by an alias and cannot be changed here.`,
    );
  }
}

/**
 * `key: value` as YAML, one entry, without the trailing newline. A long text is not folded; no value
 * is a bare `key:`.
 */
function entry(key: string, value: unknown): string {
  const nullStr = value === null ? "" : "null";
  return stringify({ [key]: value }, { lineWidth: 0, nullStr }).replace(/\n$/, "");
}

/**
 * The entry that replaces `old`: the key keeps its text as written (`2024:` stays a number, a
 * quoted key keeps its quotes), a quoted text stays quoted, a `[a, b]` list stays one line.
 */
function replacement(keySource: string, value: unknown, old: unknown, yamlText: string): string {
  // Written with a plain placeholder key, which is then swapped for the key as it stands.
  const keyed = (written: string): string => `${keySource}${written.slice(1)}`;
  const quoted =
    typeof value === "string" &&
    isScalar(old) &&
    (old.type === "QUOTE_DOUBLE" || old.type === "QUOTE_SINGLE");
  const flow = Array.isArray(value) && isSeq(old) && old.flow === true;
  if (!quoted && !flow) return keyed(entry("k", value));
  const doc = new Document({});
  const node = doc.createNode(value, { flow });
  if (quoted && isScalar(node)) node.type = (old as { type: "QUOTE_DOUBLE" | "QUOTE_SINGLE" }).type;
  doc.set("k", node);
  const range = (old as { range: [number, number, number] }).range;
  const flowCollectionPadding = /^\[\s/.test(yamlText.slice(range[0], range[1]));
  return keyed(doc.toString({ lineWidth: 0, flowCollectionPadding }).replace(/\n$/, ""));
}

/** A `[a, b]` list is written again as a whole, which would drop comments between its items. */
function guardComments(key: string, old: unknown): void {
  if (!isSeq(old) || !old.flow) return;
  const nodes = old.items as { comment?: string | null; commentBefore?: string | null }[];
  if (old.commentBefore || nodes.some((n) => n?.comment || n?.commentBefore))
    throw new Error(`"${key}" has comments inside its list and cannot be changed here.`);
}

/** A mapping (`output:`) is written again as a whole, which would drop the comments inside it. */
function guardMapComments(key: string, old: unknown): void {
  if (!isMap(old)) return;
  let commented = false;
  visit(old, {
    Node: (_, node) => {
      const n = node as { comment?: string | null; commentBefore?: string | null };
      if (n.comment || n.commentBefore) commented = true;
    },
  });
  if (commented) throw new Error(`"${key}" has comments inside and cannot be changed here.`);
}

/**
 * A comment between a key and its value, or on the `|` line of a block text, is inside the part
 * that is written again and would be lost.
 */
function guardCommentAbove(
  key: string,
  yamlText: string,
  keyEnd: number,
  old: unknown,
  valueStart: number,
): void {
  const block = isScalar(old) && (old.type === "BLOCK_LITERAL" || old.type === "BLOCK_FOLDED");
  const header = block ? yamlText.slice(valueStart).split("\n", 1)[0] : "";
  if (yamlText.slice(keyEnd, valueStart).includes("#") || header.includes("#"))
    throw new Error(`"${key}" has a comment before its value and cannot be changed here.`);
}

/**
 * Throws unless `next` is valid frontmatter in which `key` holds `value` and every other property
 * what it held in `before`: an edit that cannot be written like that is not written at all.
 */
function verified(before: string, next: string, key: string, value: unknown): string {
  const parse = (text: string) => {
    const block = locate(text)!;
    const doc = parseDocument(text.slice(block.start, block.end));
    if (doc.errors.length) throw new Error(doc.errors[0].message);
    return doc;
  };
  const read = (doc: ReturnType<typeof parseDocument>): Record<string, unknown> =>
    (doc.toJS() ?? {}) as Record<string, unknown>;
  const beforeDoc = parse(before);
  const expected = { ...read(beforeDoc), [key]: value };
  let actual: Record<string, unknown> | null = null;
  let nextDoc: ReturnType<typeof parseDocument> | null = null;
  try {
    nextDoc = parse(next);
    actual = read(nextDoc);
  } catch {
    // Reported below.
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual ?? {})]);
  if (
    !actual ||
    // `2024` and `"2024"` are two keys that read as one: a new one of them hides the other.
    duplicateKeys(nextDoc!) > duplicateKeys(beforeDoc) ||
    [...keys].some((k) => !same(actual[k], expected[k]))
  )
    throw new Error(`"${key}" cannot be changed here without damaging the frontmatter.`);
  return next;
}

/** How many keys of the root mapping name a property that an earlier key already names. */
function duplicateKeys(doc: ReturnType<typeof parseDocument>): number {
  const root = doc.contents;
  if (!isMap(root)) return 0;
  const seen = new Set<string>();
  let duplicates = 0;
  for (const pair of root.items) {
    const key = keyOf(pair);
    if (key === null) continue;
    if (seen.has(key)) duplicates++;
    seen.add(key);
  }
  return duplicates;
}

/**
 * The lines of a block list (`- item` per line) changed to hold `value`: lines of items that stay
 * and the comment lines between items are kept, other items are dropped, new ones are added after
 * the last one. Null when the list cannot be changed line by line.
 */
function blockList(
  yamlText: string,
  from: number,
  keyLength: number,
  old: YAMLSeq,
  value: unknown[],
): { text: string; end: number } | null {
  if (old.flow || !old.items.length) return null;
  const items: { start: number; end: number; value: unknown }[] = [];
  for (const item of old.items) {
    if (!isScalar(item) || !item.range) return null;
    const start = yamlText.lastIndexOf("\n", item.range[0] - 1) + 1;
    if (!/^[ \t]*-[ \t]/.test(yamlText.slice(start, item.range[0]))) return null;
    const nl = yamlText.indexOf("\n", Math.max(item.range[1] - 1, item.range[0]));
    items.push({ start, end: nl < 0 ? yamlText.length : nl + 1, value: item.value });
  }
  const eol = yamlText.includes("\r\n") ? "\r\n" : "\n";
  const indent = /^[ \t]*/.exec(yamlText.slice(items[0]!.start))![0];
  let out = "";
  let at = from;
  let next = 0;
  for (const item of items) {
    out += yamlText.slice(at, item.start);
    if (next < value.length && Object.is(item.value, value[next])) {
      out += yamlText.slice(item.start, item.end);
      next++;
    }
    at = item.end;
  }
  if (!value.length) {
    // The list is empty now: `[]` goes behind the key, the comment lines stay below.
    const colon = out.indexOf(":", keyLength) + 1;
    // An anchor or a tag of the list stays in front of its value.
    const at = colon + /^(?:[ \t]+[&!][^ \t\r\n]*)*/.exec(out.slice(colon))![0].length;
    out = `${out.slice(0, at)} []${out.slice(at)}`;
  }
  if (out && !out.endsWith("\n")) out += eol;
  for (const added of value.slice(next)) {
    const written = stringify([added], { lineWidth: 0 }).replace(/\n$/, "");
    out += `${indent}${written.replace(/\n/g, `${eol}${indent}`)}${eol}`;
  }
  return { text: out, end: at };
}

/**
 * Applies `edit` to the frontmatter of `text` and returns the new note text. Only the lines of the
 * edited key change: key order, comments and the formatting of the other keys stay byte for byte.
 * A note without frontmatter gets one for a `set`. Throws when the frontmatter is not a valid
 * YAML mapping, or when a rename would collide with an existing key.
 */
export function editFrontmatter(text: string, edit: PropertyEdit): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const block = locate(text);

  if (!block) {
    if (edit.kind !== "set") return text;
    const bom = text.charCodeAt(0) === 0xfeff ? "﻿" : "";
    return `${bom}---${eol}${entry(edit.key, edit.value).replace(/\n/g, eol)}${eol}---${eol}${text.slice(bom.length)}`;
  }

  const yamlText = text.slice(block.start, block.end);
  const doc = parseDocument(yamlText);
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  const root = doc.contents;
  if (root !== null && !isMap(root))
    throw new Error("Frontmatter must be a YAML mapping (key: value).");
  const isBlock = root === null || !root.flow;
  const pairs = root?.items ?? [];
  const find = (key: string): Pair | undefined => pairs.find((p) => keyOf(p) === key);
  const splice = (from: number, to: number, insert: string): string =>
    text.slice(0, block.start + from) + insert + text.slice(block.start + to);
  const lines = (s: string): string => s.replace(/\n/g, eol);

  if (!isBlock) {
    const next = flowFallback(text, block, doc, edit, eol);
    return edit.kind === "set" ? verified(text, next, edit.key, edit.value) : next;
  }

  if (edit.kind === "move") return moveBlock(text, block, pairs, edit, yamlText);

  function setValue(pair: Pair | undefined, edit: { key: string; value: unknown }): string {
    if (!pair) {
      const sep = yamlText === "" || yamlText.endsWith("\n") ? "" : eol;
      return splice(
        yamlText.length,
        yamlText.length,
        `${sep}${lines(entry(edit.key, edit.value))}${eol}`,
      );
    }
    guardAnchor(pair, yamlText);
    guardComments(edit.key, pair.value);
    guardMapComments(edit.key, pair.value);
    const keyRange = (pair.key as { range: [number, number, number] }).range;
    const valueRange = (pair.value as { range?: [number, number, number] } | null)?.range;
    if (isSeq(pair.value) && Array.isArray(edit.value)) {
      const list = blockList(
        yamlText,
        keyRange[0],
        keyRange[1] - keyRange[0],
        pair.value,
        edit.value,
      );
      if (list) return splice(keyRange[0], list.end, list.text);
    }
    const keySource = yamlText.slice(keyRange[0], keyRange[1]);
    const written = lines(replacement(keySource, edit.value, pair.value, yamlText));
    if (!valueRange || valueRange[1] === valueRange[0]) {
      // `key:` without a value: replace through the colon and keep what follows (a comment).
      const end = yamlText.indexOf(":", keyRange[1]) + 1;
      const next = yamlText[end];
      return splice(
        keyRange[0],
        end,
        next === undefined || /[ \t\r\n]/.test(next) ? written : `${written} `,
      );
    }
    guardCommentAbove(edit.key, yamlText, keyRange[1], pair.value, valueRange[0]);
    return splice(keyRange[0], lineContentEnd(yamlText, valueRange[1]), written);
  }

  const pair =
    edit.kind === "set" ? find(edit.key) : find(edit.kind === "rename" ? edit.from : edit.key);

  switch (edit.kind) {
    case "set":
      return verified(text, setValue(pair, edit), edit.key, edit.value);
    case "rename": {
      if (!pair) return text;
      if (edit.to !== edit.from && find(edit.to))
        throw new Error(`The property "${edit.to}" already exists.`);
      const range = (pair.key as { range: [number, number, number] }).range;
      return splice(range[0], range[1], stringify(edit.to).replace(/\n$/, ""));
    }
    case "remove": {
      if (!pair) return text;
      guardAnchor(pair, yamlText);
      const keyRange = (pair.key as { range: [number, number, number] }).range;
      const valueRange = (pair.value as { range?: [number, number, number] } | null)?.range;
      const valueEnd = valueRange ? lineContentEnd(yamlText, valueRange[1]) : keyRange[1] + 1;
      const from = yamlText.lastIndexOf("\n", keyRange[0] - 1) + 1;
      const nl = yamlText.indexOf("\n", Math.max(valueEnd - 1, keyRange[1]));
      return splice(from, nl < 0 ? yamlText.length : nl + 1, "");
    }
  }
}

/** True when the YAML parses and every alias has its anchor before it. */
function parsesWithAliases(yamlText: string): boolean {
  const doc = parseDocument(yamlText);
  if (doc.errors.length) return false;
  try {
    doc.toJS();
    return true;
  } catch {
    return false;
  }
}

/** Swaps the lines of the property with those of its neighbour; nothing else changes. */
function moveBlock(
  text: string,
  block: Block,
  pairs: Pair[],
  edit: { key: string; direction: -1 | 1 },
  yamlText: string,
): string {
  const i = pairs.findIndex((p) => keyOf(p) === edit.key);
  const j = i + edit.direction;
  if (i < 0 || j < 0 || j >= pairs.length) return text;
  const keyLine = (p: Pair): number =>
    yamlText.lastIndexOf("\n", (p.key as { range: [number, number, number] }).range[0] - 1) + 1;
  // A comment block directly above a key belongs to it and moves with it.
  const lineStart = (k: number): number => {
    let at = keyLine(pairs[k]);
    const floor = k > 0 ? keyLine(pairs[k - 1]) : 0;
    while (at > floor) {
      const prev = yamlText.lastIndexOf("\n", at - 2) + 1;
      if (prev <= floor || !/^\s*#/.test(yamlText.slice(prev, at))) break;
      at = prev;
    }
    return at;
  };
  const lo = Math.min(i, j);
  const a = lineStart(lo);
  const b = lineStart(lo + 1);
  let c: number;
  if (lo + 2 < pairs.length) c = lineStart(lo + 2);
  else {
    const last = pairs[lo + 1];
    const keyEnd = (last.key as { range: [number, number, number] }).range[1];
    const valueRange = (last.value as { range?: [number, number, number] } | null)?.range;
    const valueEnd = valueRange ? lineContentEnd(yamlText, valueRange[1]) : keyEnd + 1;
    const nl = yamlText.indexOf("\n", Math.max(valueEnd - 1, keyEnd));
    c = nl < 0 ? yamlText.length : nl + 1;
  }
  const swapped =
    yamlText.slice(0, a) + yamlText.slice(b, c) + yamlText.slice(a, b) + yamlText.slice(c);
  // An anchor and its alias must not trade places: the result has to stay valid YAML.
  if (!parsesWithAliases(swapped))
    throw new Error(`"${edit.key}" cannot be moved here: an alias would come before its anchor.`);
  return text.slice(0, block.start) + swapped + text.slice(block.end);
}

const keyName = (edit: PropertyEdit): string => (edit.kind === "rename" ? edit.from : edit.key);

/** A flow mapping (`{a: 1}`) has no lines of its own: the document is written again. */
function flowFallback(
  text: string,
  block: Block,
  doc: ReturnType<typeof parseDocument>,
  edit: PropertyEdit,
  eol: string,
): string {
  const map = doc.contents;
  // The pair is found by the key as a property names it: `2024` and `true` are no text keys.
  const at = isMap(map) ? map.items.findIndex((p) => keyOf(p) === keyName(edit)) : -1;
  switch (edit.kind) {
    case "set":
      if (at < 0 || !isMap(map)) doc.set(edit.key, edit.value);
      else {
        const pair = map.items[at]!;
        // A scalar keeps its node, and with it its quotes and comment (as `doc.set` does).
        if (isScalar(pair.value) && (edit.value === null || typeof edit.value !== "object"))
          pair.value.value = edit.value;
        else pair.value = doc.createNode(edit.value);
      }
      break;
    case "remove":
      if (at < 0 || !isMap(map)) return text;
      map.items.splice(at, 1);
      break;
    case "move": {
      if (!isMap(map)) return text;
      const j = at + edit.direction;
      if (at < 0 || j < 0 || j >= map.items.length) return text;
      [map.items[at], map.items[j]] = [map.items[j], map.items[at]];
      break;
    }
    case "rename": {
      if (at < 0 || !isMap(map)) return text;
      const pair = map.items[at]!;
      if (edit.to !== edit.from && map.items.some((p) => keyOf(p) === edit.to))
        throw new Error(`The property "${edit.to}" already exists.`);
      pair.key = doc.createNode(edit.to);
      break;
    }
  }
  const out = doc.toString().replace(/\n/g, eol);
  return text.slice(0, block.start) + out + text.slice(block.end);
}
