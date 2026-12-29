/**
 * The names a list function of a base gives to the item its expression runs on, for the completion.
 * The parser of `src-tauri/src/bases/` decides the same: only the first argument has them, and the
 * innermost list function counts.
 */

import { maskPatterns } from "./base-patterns";

const ITEM_NAMES = ["value", "index"];
const LIST_FUNCTIONS: Record<string, readonly string[]> = {
  filter: ITEM_NAMES,
  map: ITEM_NAMES,
  reduce: [...ITEM_NAMES, "acc"],
};

/** The text of a YAML value whose start is `value`, without the quoting around it. */
function unquoted(value: string): string {
  const text = value.trimStart();
  if (text.startsWith('"')) return text.slice(1).replace(/\\(["\\/])/g, "$1");
  if (text.startsWith("'")) return text.slice(1).replaceAll("''", "'");
  return text;
}

/**
 * The names that stand for the item at the end of `before`, the start of a YAML value that holds an
 * expression; empty outside of the list functions and inside a text or a pattern.
 */
export function listNames(before: string): readonly string[] {
  const expression = maskPatterns(unquoted(before));
  // The names inside each open bracket (those of the last one hold at the end), and whether it is
  // the one of a list function: its second argument has the names around it again.
  const open: (readonly string[])[] = [[]];
  const calls: boolean[] = [false];
  const token = /"(?:\\.|[^"\\])*("|$)|'(?:\\.|[^'\\])*('|$)|\.\s*(\w+)\s*\(|[()[\],]/g;
  for (const match of expression.matchAll(token)) {
    const [text, double, single, method] = match;
    const current = open.at(-1) ?? [];
    if (double === "" || single === "") return [];
    if (method !== undefined) {
      const names = Object.hasOwn(LIST_FUNCTIONS, method) ? LIST_FUNCTIONS[method] : undefined;
      open.push(names ?? current);
      calls.push(names !== undefined);
    } else if (text === "(" || text === "[") {
      open.push(current);
      calls.push(false);
    } else if ((text === ")" || text === "]") && open.length > 1) {
      open.pop();
      calls.pop();
    } else if (text === "," && calls.at(-1)) {
      open[open.length - 1] = open.at(-2) ?? [];
    }
  }
  return open.at(-1) ?? [];
}
