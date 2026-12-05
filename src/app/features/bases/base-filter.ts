import { stringify } from "yaml";

/**
 * The conditions of the filter bar of a base tab (#1017, #1030) and the `filters` they are written as.
 *
 * A condition is `file.inFolder("…")` or `file.hasTag("…")`, negated with `!`, or a comparison of a
 * property or a `file.` field with a value (`rating >= 4`, `status == "reading"`,
 * `tags.contains("book")`, `author.isEmpty()`). The bar reads a `filters` that is one such condition
 * or an `and` of them; anything else is not read, so it is shown as text and never written.
 */

export type FilterKind = "folder" | "tag" | "property";

/** A Folder row (*is* / *is not*) or a Tag row (*has* / *has not*). */
export interface PlaceCondition {
  kind: "folder" | "tag";
  negated: boolean;
  /** The folder relative to the vault, or the tag without `#`. */
  value: string;
}

/** How a property row compares: `==`, `!=`, `contains`, `isEmpty()`, `<`, … and `== true`. */
export type PropertyOperator =
  | "is"
  | "isNot"
  | "contains"
  | "isEmpty"
  | "isNotEmpty"
  | "lt"
  | "le"
  | "gt"
  | "ge"
  | "isChecked"
  | "isNotChecked";

/**
 * The value of a property row as its literal: a text (`"reading"`), a number as written (`4`,
 * `-1.5`) or a day (`date("2026-06-10")`).
 */
export interface FilterValue {
  type: "text" | "number" | "date";
  text: string;
}

/** A Property row: a property or a `file.` field, an operator and, for most operators, a value. */
export interface PropertyCondition {
  kind: "property";
  /** As an entry of `order`: `status`, `note.file.x` for a property named `file.x`, `file.size`. */
  field: string;
  operator: PropertyOperator;
  /** Null for the operators without one: empty, not empty, checked, not checked. */
  value: FilterValue | null;
}

/** A row of the filter bar. */
export type FilterCondition = PlaceCondition | PropertyCondition;

const FUNCTIONS: Record<PlaceCondition["kind"], string> = { folder: "inFolder", tag: "hasTag" };

/** The comparison operators and their symbol in an expression. */
const COMPARISONS: Partial<Record<PropertyOperator, string>> = {
  is: "==",
  isNot: "!=",
  lt: "<",
  le: "<=",
  gt: ">",
  ge: ">=",
};

/** Whether `operator` takes a value. */
export function takesValue(operator: PropertyOperator): boolean {
  return operator in COMPARISONS || operator === "contains";
}

/** The `file.` fields a property row can compare, with the type of their values. */
export const FILE_FIELD_TYPES: Readonly<Record<string, "text" | "number" | "date" | "list">> = {
  "file.name": "text",
  "file.basename": "text",
  "file.path": "text",
  "file.folder": "text",
  "file.ext": "text",
  "file.size": "number",
  "file.ctime": "date",
  "file.mtime": "date",
  "file.tags": "list",
  "file.links": "list",
  "file.embeds": "list",
  "file.backlinks": "list",
};

/** The names the expression parser reads as something else than a property (bases/expr.rs `name`). */
const RESERVED = new Set(["true", "false", "file", "note", "formula", "this"]);
/** A name the expression parser reads as one token (bases/expr.rs `tokens`). */
const NAME = /^[\p{Alphabetic}_$][\p{Alphabetic}\p{N}_$]*$/u;
/** A number as the expression parser reads it, with a unary `-`. */
const NUMBER = /^-?\d+(?:\.\d+)?$/u;
/** A day as the date picker gives it. */
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** The field of a property `name`, as `propertyColumn` of base-edit.ts writes it. */
export function propertyField(name: string): string {
  return /^(file|formula|note)(\.|\[)/u.test(name) || name === "file" ? `note.${name}` : name;
}

/** The property a field names; null for a `file.` field. */
export function fieldProperty(field: string): string | null {
  if (field in FILE_FIELD_TYPES) return null;
  return field.startsWith("note.") ? field.slice("note.".length) : field;
}

/** The field as an expression: `status`, `note["my status"]`, `file.size`. */
export function fieldExpression(field: string): string {
  const name = fieldProperty(field);
  if (name === null) return field;
  return NAME.test(name) && !RESERVED.has(name) ? name : `note[${stringLiteral(name)}]`;
}

/** `value` as a literal: `"reading"`, `4`, `date("2026-06-10")`. */
function valueExpression(value: FilterValue): string {
  if (value.type === "number") return value.text;
  if (value.type === "date") return `date(${stringLiteral(value.text)})`;
  return stringLiteral(value.text);
}

/**
 * The expression of `condition`: `file.inFolder("Books")`, `!file.hasTag("done")`, `rating >= 4`,
 * `status == "reading"`, `tags.contains("book")`, `!author.isEmpty()`, `done == true`.
 */
export function conditionExpression(condition: FilterCondition): string {
  if (condition.kind !== "property") {
    const call = `file.${FUNCTIONS[condition.kind]}(${stringLiteral(condition.value)})`;
    return condition.negated ? `!${call}` : call;
  }
  const field = fieldExpression(condition.field);
  const value = condition.value ? valueExpression(condition.value) : "";
  switch (condition.operator) {
    case "isEmpty":
      return `${field}.isEmpty()`;
    case "isNotEmpty":
      return `!${field}.isEmpty()`;
    case "isChecked":
      return `${field} == true`;
    case "isNotChecked":
      return `${field} != true`;
    case "contains":
      return `${field}.contains(${value})`;
    default:
      return `${field} ${COMPARISONS[condition.operator]!} ${value}`;
  }
}

/** Whether `value` can be written: a number as the parser reads it, a day as the picker gives it. */
export function validValue(value: FilterValue): boolean {
  if (value.type === "number") return NUMBER.test(value.text);
  if (value.type === "date") return DAY.test(value.text);
  return true;
}

/** `n` as a number literal of an expression, without an exponent: `4`, `-1.5`; null for NaN. */
export function numberLiteral(n: number): string | null {
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });
}

/**
 * `value` as a string literal of an expression: `"` and `\` get a `\`, a line break and a tab are
 * written `\n` and `\t` (bases/expr.rs `string`).
 */
export function stringLiteral(value: string): string {
  const escaped = value.replace(/[\\"\n\t]/gu, (c) =>
    c === "\n" ? "\\n" : c === "\t" ? "\\t" : `\\${c}`,
  );
  return `"${escaped}"`;
}

/** A string literal in double or single quotes. */
const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`;
/** A property or a `file.` field: `status`, `note.status`, `note["my status"]`, `file.size`. */
const FIELD = String.raw`file\.[A-Za-z]+|note\s*\.\s*[^\s.()\[\]!=<>"']+|note\s*\[\s*(?:${STRING})\s*\]|[^\s.()\[\]!=<>"']+`;
const EMPTY = new RegExp(String.raw`^\s*(!?)\s*(${FIELD})\s*\.\s*isEmpty\s*\(\s*\)\s*$`, "su");
const CONTAINS = new RegExp(
  String.raw`^\s*(${FIELD})\s*\.\s*contains\s*\(\s*(${STRING})\s*\)\s*$`,
  "su",
);
const COMPARISON = new RegExp(
  String.raw`^\s*(${FIELD})\s*(==|!=|<=|>=|<|>)\s*(${STRING}|-?\d+(?:\.\d+)?|date\s*\(\s*(?:${STRING})\s*\)|true)\s*$`,
  "su",
);
const OPERATORS: Record<string, PropertyOperator> = {
  "==": "is",
  "!=": "isNot",
  "<": "lt",
  "<=": "le",
  ">": "gt",
  ">=": "ge",
};

/** Reads a string literal as the expression parser does; null for anything else. */
function readLiteral(text: string): string | null {
  const match = /^"((?:[^"\\]|\\.)*)"$|^'((?:[^'\\]|\\.)*)'$/su.exec(text);
  if (!match) return null;
  return (match[1] ?? match[2] ?? "").replace(/\\(.)/gsu, (_, c: string) =>
    c === "n" ? "\n" : c === "t" ? "\t" : c,
  );
}

/** The field an expression of a property or `file.` field names; null for anything else. */
function readField(text: string): string | null {
  if (text.startsWith("file.")) return text in FILE_FIELD_TYPES ? text : null;
  const member = /^note\s*\.\s*(.*)$/su.exec(text);
  if (member) return NAME.test(member[1]!) ? propertyField(member[1]!) : null;
  const bracket = /^note\s*\[\s*(.*?)\s*\]$/su.exec(text);
  if (bracket) {
    const name = readLiteral(bracket[1]!);
    return name === null ? null : propertyField(name);
  }
  return NAME.test(text) && !RESERVED.has(text) ? propertyField(text) : null;
}

/** The value of a literal of a comparison; null for a value the bar does not write. */
function readValue(text: string): FilterValue | null {
  if (NUMBER.test(text)) return { type: "number", text };
  const date = /^date\s*\(\s*(.*?)\s*\)$/su.exec(text);
  if (date) {
    const day = readLiteral(date[1]!);
    return day !== null && DAY.test(day) ? { type: "date", text: day } : null;
  }
  const literal = readLiteral(text);
  return literal === null ? null : { type: "text", text: literal };
}

/** The property row an expression is; null when it is any other expression. */
function parsePropertyCondition(expression: string): PropertyCondition | null {
  const empty = EMPTY.exec(expression);
  if (empty) {
    const field = readField(empty[2]!);
    if (field === null) return null;
    return { kind: "property", field, operator: empty[1] ? "isNotEmpty" : "isEmpty", value: null };
  }
  const contains = CONTAINS.exec(expression);
  if (contains) {
    const field = readField(contains[1]!);
    const text = readLiteral(contains[2]!);
    if (field === null || text === null) return null;
    return { kind: "property", field, operator: "contains", value: { type: "text", text } };
  }
  const comparison = COMPARISON.exec(expression);
  if (!comparison) return null;
  const field = readField(comparison[1]!);
  if (field === null) return null;
  const symbol = comparison[2]!;
  if (comparison[3] === "true") {
    // `== true` and `!= true` are the rows of a checkbox; `x < true` is no row.
    if (symbol !== "==" && symbol !== "!=") return null;
    return {
      kind: "property",
      field,
      operator: symbol === "==" ? "isChecked" : "isNotChecked",
      value: null,
    };
  }
  const value = readValue(comparison[3]!);
  if (value === null) return null;
  return { kind: "property", field, operator: OPERATORS[symbol]!, value };
}

/** The condition an expression is; null when it is any other expression. */
export function parseCondition(expression: string): FilterCondition | null {
  const match = /^\s*(!?)\s*file\.(inFolder|hasTag)\(\s*(.*?)\s*\)\s*$/su.exec(expression);
  if (!match) return parsePropertyCondition(expression);
  const value = readLiteral(match[3]!);
  if (value === null) return null;
  // One literal only: `file.hasTag("a", "b")` is no condition of the bar.
  return { kind: match[2] === "inFolder" ? "folder" : "tag", negated: match[1] === "!", value };
}

/** The value of `filters` for `conditions`: none, one expression, or an `and` of them. */
export function filtersValue(conditions: readonly FilterCondition[]): unknown {
  const expressions = conditions.map(conditionExpression);
  if (expressions.length === 0) return undefined;
  if (expressions.length === 1) return expressions[0];
  return { and: expressions };
}

/**
 * The conditions of a `filters` value as the YAML holds it (undefined or null: no key); null when
 * the bar cannot read it: an `or`, a `not`, a group in a group, another function or expression.
 */
export function readFilters(value: unknown): FilterCondition[] | null {
  if (value === undefined || value === null) return [];
  if (typeof value === "string") {
    const condition = parseCondition(value);
    return condition ? [condition] : null;
  }
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  const entries = (value as Record<string, unknown>)["and"];
  if (keys.length !== 1 || !Array.isArray(entries)) return null;
  const conditions: FilterCondition[] = [];
  for (const entry of entries) {
    const condition = typeof entry === "string" ? parseCondition(entry) : null;
    if (!condition) return null;
    conditions.push(condition);
  }
  return conditions;
}

/** A `filters` value as text: an expression as it is, a group as its YAML. */
export function filtersText(value: unknown): string {
  if (typeof value === "string") return value;
  return stringify(value).trimEnd();
}
