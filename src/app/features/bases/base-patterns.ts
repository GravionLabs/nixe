/**
 * The regular expressions `/pattern/flags` of a base expression, for the completion and the
 * diagnostics. The tokens of `src-tauri/src/bases/expr/` decide the same: a `/` starts a pattern where
 * a value is expected, elsewhere it divides.
 */

/** The last character of a value: a name, a number or a closed bracket. */
const VALUE_END = /[\p{L}\p{N}_$)\]]/u;
const FLAG = /[\p{L}\p{N}_$]/u;

/** The position behind the text or pattern that starts at `start`, `null` when it is not closed. */
function closed(expression: string, start: number): number | null {
  const quote = expression[start];
  let inClass = false;
  for (let i = start + 1; i < expression.length; i++) {
    const c = expression[i];
    if (c === "\\") i++;
    else if (c === quote && !inClass) return i + 1;
    else if (quote === "/" && c === "[") inClass = true;
    else if (c === "]") inClass = false;
  }
  return null;
}

/**
 * `expression` with every pattern as a number of the same length, so that nothing inside a pattern
 * is read as a text, a bracket or a name. One that is not closed becomes a text that is not closed.
 */
export function maskPatterns(expression: string): string {
  let out = "";
  let valueBefore = false;
  let i = 0;
  while (i < expression.length) {
    const c = expression[i] as string;
    const pattern = c === "/" && !valueBefore;
    if (pattern || c === '"' || c === "'") {
      let end = closed(expression, i);
      if (end === null) {
        const rest = expression.length - i - 1;
        return out + (pattern ? `"${"0".repeat(rest)}` : expression.slice(i));
      }
      while (pattern && FLAG.test(expression[end] ?? "")) end++;
      out += pattern ? "0".repeat(end - i) : expression.slice(i, end);
      valueBefore = true;
      i = end;
      continue;
    }
    if (!/\s/.test(c)) valueBefore = VALUE_END.test(c);
    out += c;
    i++;
  }
  return out;
}
