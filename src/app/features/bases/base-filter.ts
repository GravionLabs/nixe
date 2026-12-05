import { stringify } from "yaml";

/**
 * The conditions of the filter bar of a base tab (#1017) and the `filters` they are written as.
 *
 * A condition is `file.inFolder("…")` or `file.hasTag("…")`, negated with `!`. The bar reads a
 * `filters` that is one such condition or an `and` of them; anything else is not read, so it is
 * shown as text and never written.
 */

export type FilterKind = "folder" | "tag";

/** A row of the filter bar: Folder is / is not, Tag has / has not. */
export interface FilterCondition {
  kind: FilterKind;
  negated: boolean;
  /** The folder relative to the vault, or the tag without `#`. */
  value: string;
}

const FUNCTIONS: Record<FilterKind, string> = { folder: "inFolder", tag: "hasTag" };

/** The expression of `condition`: `file.inFolder("Books")`, `!file.hasTag("done")`. */
export function conditionExpression(condition: FilterCondition): string {
  const call = `file.${FUNCTIONS[condition.kind]}(${stringLiteral(condition.value)})`;
  return condition.negated ? `!${call}` : call;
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

/** Reads a string literal as the expression parser does; null for anything else. */
function readLiteral(text: string): string | null {
  const match = /^"((?:[^"\\]|\\.)*)"$|^'((?:[^'\\]|\\.)*)'$/su.exec(text);
  if (!match) return null;
  return (match[1] ?? match[2] ?? "").replace(/\\(.)/gsu, (_, c: string) =>
    c === "n" ? "\n" : c === "t" ? "\t" : c,
  );
}

/** The condition an expression is; null when it is any other expression. */
export function parseCondition(expression: string): FilterCondition | null {
  const match = /^\s*(!?)\s*file\.(inFolder|hasTag)\(\s*(.*?)\s*\)\s*$/su.exec(expression);
  if (!match) return null;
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
 * the bar cannot read it: an `or`, a `not`, a group in a group, another function, a comparison.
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
