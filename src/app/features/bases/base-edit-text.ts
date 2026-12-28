import type { Pair, Scalar, YAMLMap, YAMLSeq } from "yaml";
import { isScalar, parse } from "yaml";

import type { Insertion } from "./base-edit-types";

/** Appends `entry` to a list written `[a, b]`; refused with a comment inside. */
export function intoFlowList(text: string, list: YAMLSeq, entry: string): Insertion | null {
  const [start, end] = list.range!;
  if (text[start] !== "[" || text[end - 1] !== "]") return null;
  // The text between the entries holds only brackets, commas and space: no comment.
  let cursor = start;
  for (const item of list.items as Scalar[]) {
    if (text.slice(cursor, item.range![0]).includes("#")) return null;
    cursor = item.range![1];
  }
  if (text.slice(cursor, end).includes("#")) return null;
  const last = list.items.at(-1) as Scalar | undefined;
  if (!last) return { at: end - 1, text: entry };
  return { at: last.range![1], text: `, ${entry}` };
}

/** Appends `entry` to a list written `- a` on lines of their own, as its last line. */
export function intoBlockList(
  text: string,
  list: YAMLSeq,
  entry: string,
  eol: string,
): Insertion | null {
  const last = list.items.at(-1) as Scalar | undefined;
  if (!last) return null;
  const dash = text.lastIndexOf("-", last.range![0]);
  if (dash < 0) return null;
  const indent = text.slice(text.lastIndexOf("\n", dash) + 1, dash);
  if (!/^ *$/.test(indent)) return null;
  return insertLine(text, afterLine(text, last.range![1]), `${indent}- ${entry}`, eol);
}

/** A new line at `at`, the start of a line or the end of a text without a line end. */
export function insertLine(text: string, at: number, line: string, eol: string): Insertion {
  return at === text.length && text.length > 0 && !text.endsWith("\n")
    ? { at, text: eol + line }
    : { at, text: line + eol };
}

/** The pair of `key` in `map`. */
export function pairOf(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((pair) => isScalar(pair.key) && pair.key.value === key);
}

/** The column of the offset `at`. */
export function columnOf(text: string, at: number): number {
  return at - (text.lastIndexOf("\n", at - 1) + 1);
}

/** The offset of the line end (`\n`, or the end of the text) of the line that holds `at`. */
export function lineEnd(text: string, at: number): number {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
}

/** `at` moved before a `\r` that ends the line with `\n`. */
export function beforeEol(text: string, at: number): number {
  return text[at - 1] === "\r" ? at - 1 : at;
}

/**
 * The start of the line after the one that ends at `end`, the end of a node; a node that ends with
 * its line break ends there already. The end of the text when there is no next line.
 */
export function afterLine(text: string, end: number): number {
  if (end > 0 && text[end - 1] === "\n") return end;
  const at = lineEnd(text, end);
  return at < text.length ? at + 1 : at;
}

/** What goes before an appended block: a line end when the text does not end with one. */
export function lineStart(text: string, eol: string): string {
  return text.length > 0 && !text.endsWith("\n") ? eol : "";
}

/**
 * `value` as a YAML scalar that reads back as the same string in a flow and in a block list: plain
 * when it can be, else double-quoted.
 */
export function scalarText(value: string): string {
  const plain =
    value === value.trim() &&
    value !== "" &&
    !/[#,[\]{}:"'&*!|>%@`]/.test(value) &&
    !/^[-?]/.test(value) &&
    readsAs(`[${value}]`, value) &&
    readsAs(`- ${value}`, value);
  return plain ? value : JSON.stringify(value);
}

/**
 * An expression as a YAML scalar: plain when it can be, else in single quotes (an expression
 * usually holds `"`), else double-quoted for a control character.
 */
export function expressionScalar(expression: string): string {
  const plain = scalarText(expression);
  const control = [...expression].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
  if (!plain.startsWith('"') || control) return plain;
  return `'${expression.replaceAll("'", "''")}'`;
}

export function readsAs(source: string, value: string): boolean {
  try {
    const list: unknown = parse(source);
    return Array.isArray(list) && list.length === 1 && list[0] === value;
  } catch {
    return false;
  }
}
