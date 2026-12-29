import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { Diagnostic } from "@codemirror/lint";
import type { Pair, Scalar } from "yaml";
import { isMap, isPair, isScalar, parseDocument, visit } from "yaml";

import { listNames } from "./base-list-names";
import { maskPatterns } from "./base-patterns";
import { SUMMARY_NAMES } from "./base-summary-names";

/**
 * Completion and diagnostics for the YAML of a base (#1021). Both are pure functions over the text,
 * so they are tested without an editor; `baseCompletion` and `baseDiagnostics` put them into
 * CodeMirror. The names follow `docs/bases.md` and the parser of `src-tauri/src/bases/`.
 */

/** A diagnostic of the text; the offsets count characters of the text. */
export interface BaseDiagnostic {
  from: number;
  to: number;
  severity: "error" | "warning";
  message: string;
}

/** The completions at a position: `from` is where the replaced word starts. */
export interface BaseCompletions {
  from: number;
  options: Completion[];
}

const BASE_KEYS = ["filters", "formulas", "properties", "views", "summaries"];
const VIEW_KEYS = [
  "type",
  "name",
  "filters",
  "order",
  "sort",
  "groupBy",
  "groupOrder",
  "limit",
  "image",
  "imageFit",
  "imageAspectRatio",
  "cardSize",
  "columnWidth",
  "markers",
  "indentProperties",
  "separator",
  "summaries",
];
const GROUP_KEYS = ["and", "or", "not"];
const SORT_KEYS = ["property", "direction"];

/** The `file.` fields (`file.properties` included). */
export const FILE_FIELDS = [
  "name",
  "basename",
  "path",
  "folder",
  "ext",
  "size",
  "ctime",
  "mtime",
  "tags",
  "links",
  "embeds",
  "backlinks",
  "properties",
];

/** The functions of `file.`, with their signature. */
const FILE_FUNCTIONS: Record<string, string> = {
  hasTag: '("a", "b")',
  inFolder: '("folder")',
  hasLink: '("Note")',
  hasProperty: '("name")',
};

/** The global functions, with their signature. */
const GLOBAL_FUNCTIONS: Record<string, string> = {
  if: "(condition, then, [else])",
  list: "(x)",
  number: "(x)",
  date: "(x)",
  duration: "(x)",
  now: "()",
  today: "()",
  random: "()",
  min: "(a, b, …)",
  max: "(a, b, …)",
  link: "(path, [text])",
  html: "(text)",
  escapeHTML: "(text)",
  image: "(x)",
};

/** The functions of a value (`x.lower()`), with their signature. */
const METHODS: Record<string, string> = {
  isTruthy: "()",
  isType: "(type)",
  toString: "()",
  isEmpty: "()",
  contains: "(a)",
  containsAll: "(a, b, …)",
  containsAny: "(a, b, …)",
  startsWith: "(a)",
  endsWith: "(a)",
  matches: "(text)",
  lower: "()",
  title: "()",
  trim: "()",
  reverse: "()",
  replace: "(a or /a/, b)",
  slice: "(start, [end])",
  split: "(separator or /a/, [n])",
  repeat: "(n)",
  join: "(separator)",
  flat: "()",
  unique: "()",
  sort: "()",
  mean: "()",
  sum: "()",
  min: "()",
  max: "()",
  median: "()",
  stddev: "()",
  earliest: "()",
  latest: "()",
  keys: "()",
  values: "()",
  filter: "(expression)",
  map: "(expression)",
  reduce: "(expression, start)",
  format: "(format)",
  date: "()",
  time: "()",
  relative: "()",
  abs: "()",
  ceil: "()",
  floor: "()",
  round: "([digits])",
  toFixed: "(digits)",
};

/** The keys that hold an expression or a property as their value. */
const EXPRESSION_KEYS = new Set(["filters", "formulas", "groupBy", "image", "property"]);
const ENUM_VALUES: Record<string, string[]> = {
  type: ["table", "cards", "list", "kanban"],
  direction: ["ASC", "DESC"],
  groupOrder: ["ASC", "DESC"],
  imageFit: ["cover", "contain"],
  markers: ["bullet", "number", "none"],
};

/** The `key:` of a line of YAML: its indent (that of the dash for a list item) and its key. */
const KEY_LINE = /^(\s*)(-\s+)?("[^"]*"|'[^']*'|[\w.-]+)\s*:(?:\s|$)/;
const DASH_LINE = /^(\s*)-\s+/;

interface Where {
  /** The keys above the line, nearest first. */
  chain: string[];
  /** The key of the line when the cursor is behind its colon. */
  key: string | null;
  /** The cursor is on a list item that has no key yet. */
  item: boolean;
}

function unquote(key: string): string {
  return /^["']/.test(key) ? key.slice(1, -1) : key;
}

function whereIs(lines: string[], lineIndex: number, before: string): Where {
  const dash = DASH_LINE.exec(before);
  const lead = /^\s*/.exec(before)?.[0].length ?? 0;
  let limit = dash ? dash[0].length : lead;
  const own = KEY_LINE.exec(before);
  const chain: string[] = [];
  for (let i = lineIndex - 1; i >= 0 && limit > 0; i--) {
    const line = lines[i] ?? "";
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const match = KEY_LINE.exec(line);
    const indent = /^\s*/.exec(line)?.[0].length ?? 0;
    if (!match) continue;
    const contentIndent = match[2] ? indent + match[2].length : indent;
    if (contentIndent < limit) {
      chain.push(unquote(match[3] ?? ""));
      limit = contentIndent;
    } else if (match[2]) {
      // An item whose key is a sibling: its list belongs to a key at the dash or above.
      limit = Math.min(limit, indent + 1);
    }
  }
  return { chain, key: own ? unquote(own[3] ?? "") : null, item: !!dash && !own };
}

function propertyOption(
  name: string,
  inExpression: boolean,
  hidden: readonly string[] = [],
): Completion {
  const plain = /^[A-Za-z_][\w]*$/.test(name) && !hidden.includes(name);
  return {
    label: name,
    type: "property",
    detail: $localize`:@@base.completion.property:property`,
    apply: inExpression && !plain ? `note["${name}"]` : name,
  };
}

function fileOptions(): Completion[] {
  return FILE_FIELDS.map((f) => ({
    label: `file.${f}`,
    type: "property",
    detail: $localize`:@@base.completion.fileField:file field`,
  }));
}

function fileFunctionOptions(): Completion[] {
  return Object.entries(FILE_FUNCTIONS).map(([name, signature]) => ({
    label: `file.${name}`,
    type: "function",
    detail: signature,
    apply: `file.${name}(`,
  }));
}

function globalOptions(): Completion[] {
  return Object.entries(GLOBAL_FUNCTIONS).map(([name, signature]) => ({
    label: name,
    type: "function",
    detail: signature,
    apply: `${name}(`,
  }));
}

function methodOptions(): Completion[] {
  return Object.entries(METHODS).map(([name, signature]) => ({
    label: name,
    type: "method",
    detail: signature,
    apply: `${name}(`,
  }));
}

function keyOptions(keys: string[]): Completion[] {
  return keys.map((k) => ({ label: k, type: "keyword", apply: `${k}: ` }));
}

/**
 * What to offer at `pos`: the keys of a base and a view, the values of `type` and the like, the
 * property names of the vault and the `file.` fields in `order`, `sort` and expressions, and the
 * functions with their signature. `properties` are the property names of the vault.
 */
export function baseCompletions(
  text: string,
  pos: number,
  properties: readonly string[],
): BaseCompletions | null {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const before = text.slice(lineStart, pos);
  if (before.trimStart().startsWith("#")) return null;
  const lines = text.slice(0, lineStart).split("\n");
  const where = whereIs(lines, lines.length - 1, before);
  const inline = before.replace(DASH_LINE, "").replace(/^\s+/, "");
  // The text the word is part of: after the colon for a key line, else the whole line.
  const colon = where.key !== null ? before.indexOf(":", before.indexOf(where.key)) : -1;
  const valueText = colon >= 0 ? before.slice(colon + 1) : inline;
  const wordMatch = /[\w.]*$/.exec(valueText);
  const word = wordMatch?.[0] ?? "";
  const from = pos - word.length;
  const parent = where.chain[0] ?? null;

  const inValue = colon >= 0;
  // Below `summaries` of a view a key is a property, whatever it is called.
  if (parent === "summaries" && where.chain.includes("views")) {
    const options = inValue
      ? summaryNames(text).map((name) => ({ label: name, type: "enum" }))
      : [...properties.map((p) => propertyOption(p, false)), ...fileOptions()];
    return { from, options };
  }
  // Below `summaries` of the base a key is a name of the user's, its value an expression.
  if (where.chain.length === 1 && parent === "summaries") {
    return inValue ? summaryCompletions(pos, word, listNames(valueText)) : null;
  }
  const enumValues = where.key !== null && inValue ? ENUM_VALUES[where.key] : undefined;
  if (enumValues) {
    return { from, options: enumValues.map((v) => ({ label: v, type: "enum" })) };
  }

  // A key position: no colon yet on the line (a list item of a key's list included).
  if (!inValue) {
    if (parent === "order" || (where.item && parent === "groupBy")) {
      return {
        from,
        options: [...properties.map((p) => propertyOption(p, false)), ...fileOptions()],
      };
    }
    if (parent === "properties" && where.chain.length === 1) {
      return {
        from,
        options: [...properties.map((p) => propertyOption(p, false)), ...fileOptions()],
      };
    }
    if (
      where.item &&
      (parent === "filters" || parent === "and" || parent === "or" || parent === "not")
    ) {
      return expressionCompletions(pos, word, properties, listNames(valueText));
    }
    if (parent === "sort") return { from, options: keyOptions(SORT_KEYS) };
    if (parent === "formulas") return null;
    if (parent === "views") return { from, options: keyOptions(VIEW_KEYS) };
    if (parent === null) return { from, options: keyOptions(BASE_KEYS) };
    if (parent === "filters" || GROUP_KEYS.includes(parent)) {
      return { from, options: keyOptions(GROUP_KEYS) };
    }
    if (where.chain.includes("views")) return { from, options: keyOptions(VIEW_KEYS) };
    return null;
  }

  if (
    (where.key !== null && EXPRESSION_KEYS.has(where.key)) ||
    parent === "formulas" ||
    parent === "filters" ||
    GROUP_KEYS.includes(parent ?? "")
  ) {
    return expressionCompletions(pos, word, properties, listNames(valueText));
  }
  return null;
}

/** The names a view can use: those of `summaries` of the base, then the other built-in ones. */
function summaryNames(text: string): string[] {
  const summaries = parseDocument(text, { prettyErrors: false }).get("summaries");
  const own = isMap(summaries)
    ? summaries.items.map((pair) => String(isScalar(pair.key) ? pair.key.value : pair.key))
    : [];
  return [...new Set([...own, ...SUMMARY_NAMES])];
}

/** The completions of a summary formula: it reads no note, only `values`. */
function summaryCompletions(pos: number, word: string, names: readonly string[]): BaseCompletions {
  if (word.includes(".")) {
    return { from: pos - (word.length - word.lastIndexOf(".") - 1), options: methodOptions() };
  }
  const variables = ["values", ...names].map((name) => ({ label: name, type: "variable" }));
  return { from: pos - word.length, options: [...variables, ...globalOptions()] };
}

/**
 * The completions of an expression that ends in `word`. CodeMirror matches the labels with the text
 * from `from` on, so the functions of a value start after the dot and leave the value itself.
 */
function expressionCompletions(
  pos: number,
  word: string,
  properties: readonly string[],
  names: readonly string[],
): BaseCompletions {
  const options = expressionOptions(word, properties, names);
  const ofValue = options[0]?.type === "method";
  const length = ofValue ? word.length - word.lastIndexOf(".") - 1 : word.length;
  return { from: pos - length, options };
}

/**
 * The names of an expression: after `x.` the functions of a value, else properties and globals.
 * `names` are those of the item of a list function; they hide the properties called the same.
 */
function expressionOptions(
  word: string,
  properties: readonly string[],
  names: readonly string[],
): Completion[] {
  if (/^file\.\w*$/.test(word)) return [...fileOptions(), ...fileFunctionOptions()];
  if (word.includes(".")) return methodOptions();
  return [
    ...names.map((name) => ({
      label: name,
      type: "variable",
      detail: $localize`:@@base.completion.listName:list function`,
    })),
    ...properties.map((p) => propertyOption(p, true, names)),
    ...fileOptions(),
    ...fileFunctionOptions(),
    ...globalOptions(),
  ];
}

/** The CodeMirror source: `properties` is read at each completion, the vault may change. */
export function baseCompletionSource(properties: () => readonly string[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const result = baseCompletions(context.state.doc.toString(), context.pos, properties());
    if (!result) return null;
    // Typing a key or a name needs at least one character; Ctrl+Space shows all.
    if (!context.explicit && result.from === context.pos) return null;
    // A dot asks again, as the options after it are others; those of `file.` are already there.
    const afterDot = context.state.sliceDoc(result.from - 1, result.from) === ".";
    const validFor = afterDot ? /^\w*$/ : /^(file\.)?\w*$/;
    return { from: result.from, options: result.options, validFor };
  };
}

/** The `file.` fields a column can show; others are read but not applied. */
const FILE_FIELD_SET = new Set(FILE_FIELDS);

/**
 * The names of functions an expression calls that no function of that name exists for: a global
 * one, one of a value, or of `file.`. A call inside a text or a pattern is not looked at.
 */
export function unknownFunctions(written: string): { from: number; to: number; name: string }[] {
  const expression = maskPatterns(written);
  const found: { from: number; to: number; name: string }[] = [];
  let i = 0;
  while (i < expression.length) {
    const c = expression[i] as string;
    if (c === '"' || c === "'") {
      i++;
      while (i < expression.length && expression[i] !== c) i += expression[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const start = i;
      while (i < expression.length && /[\w]/.test(expression[i] as string)) i++;
      const name = expression.slice(start, i);
      let j = i;
      while (j < expression.length && /\s/.test(expression[j] as string)) j++;
      if (expression[j] !== "(") continue;
      let k = start - 1;
      while (k >= 0 && /\s/.test(expression[k] as string)) k--;
      const dotted = k >= 0 && expression[k] === ".";
      let known: boolean;
      if (!dotted) {
        known = name in GLOBAL_FUNCTIONS;
      } else {
        // `file.` and `this.file.`; a field called `file` of an object is a value like another.
        const ofFile = /(?<!\.\s*|\w)(?:this\s*\.\s*)?file\s*$/.test(expression.slice(0, k));
        known = ofFile ? name in FILE_FUNCTIONS : name in METHODS;
      }
      if (!known) found.push({ from: start, to: i, name });
      continue;
    }
    i++;
  }
  return found;
}

/**
 * The problems of the text: invalid YAML and unknown functions in the expressions of `filters`,
 * `formulas` and `summaries` of the base are errors (the view would show them); parts that are read but not applied are warnings.
 */
export function baseDiagnostics(text: string): BaseDiagnostic[] {
  const result: BaseDiagnostic[] = [];
  const doc = parseDocument(text, { prettyErrors: false });
  for (const error of doc.errors) {
    const from = Math.min(error.pos[0], text.length);
    const to = Math.max(from, Math.min(error.pos[1], text.length));
    result.push({
      from,
      to: to === from ? Math.min(from + 1, text.length) : to,
      severity: "error",
      message: (error.message.split("\n")[0] ?? error.message).trim(),
    });
  }
  if (doc.errors.length > 0 && doc.contents === null) return result;

  visit(doc, {
    Scalar(key, node: Scalar, path) {
      if (key === "key" || typeof node.value !== "string" || !node.range) return;
      const ancestors = path.filter((p): p is Pair => isPair(p));
      const names = ancestors.map((p) => (isScalar(p.key) ? String(p.key.value) : ""));
      // `summaries` of the base holds expressions, that of a view names.
      const expression =
        names[0] === "summaries" || names.includes("filters") || names.includes("formulas");
      if (expression) {
        const offset = node.type === "PLAIN" ? node.range[0] : node.range[0] + 1;
        // Escapes and folded lines move the offsets of a quoted or block text; only a text
        // that is written as it is read gets the exact place.
        const exact = text.slice(offset, offset + node.value.length) === node.value;
        for (const unknown of unknownFunctions(node.value)) {
          result.push({
            from: exact ? offset + unknown.from : node.range[0],
            to: exact ? offset + unknown.to : node.range[1],
            severity: "error",
            message: $localize`:@@base.diagnostic.unknownFunction:Unknown function \`${unknown.name}:name:\` in \`${node.value}:expression:\``,
          });
        }
      } else if (names.at(-1) === "order") {
        const match = /^file\.(\w+)$/.exec(node.value);
        if (match && !FILE_FIELD_SET.has(match[1] ?? "")) {
          result.push({
            from: node.range[0],
            to: node.range[1],
            severity: "warning",
            message: $localize`:@@base.diagnostic.unknownField:Column of the unknown field \`${node.value}:field:\` is read but not applied`,
          });
        }
      }
    },
  });
  result.sort((a, b) => a.from - b.from);
  return result;
}

/** The diagnostics as the CodeMirror linter takes them. */
export function toLintDiagnostics(found: readonly BaseDiagnostic[]): Diagnostic[] {
  return found.map((d) => ({ from: d.from, to: d.to, severity: d.severity, message: d.message }));
}
