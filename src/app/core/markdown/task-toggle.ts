/** A task list item: optional quote markers, indent, list marker, then `[ ]`, `[x]` or `[X]`. */
const TASK_LINE = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/**
 * Sets the task on the 0-based `line` to `checked` and returns the new text.
 * Returns null when the line is no `[ ]`/`[x]` task (`- [/]` and other markers stay as they are),
 * is outside the text, or is already in that state. Only the one character changes, so line endings
 * and the rest of the line are kept.
 */
export function setTaskState(text: string, line: number, checked: boolean): string | null {
  if (!Number.isInteger(line) || line < 0) return null;
  const lines = text.split("\n");
  const current = lines[line];
  if (current === undefined) return null;
  const match = TASK_LINE.exec(current);
  if (!match) return null;
  const mark = checked ? "x" : " ";
  if (match[2] === mark || (checked && match[2] === "X")) return null;
  lines[line] = match[1] + mark + current.slice(match[1].length + 1);
  return lines.join("\n");
}

/** A source line with its checkbox state removed, to tell whether the line is still the one rendered. */
export function taskShape(line: string): string {
  return line.trimEnd().replace(TASK_LINE, "$1 $3");
}

/**
 * Sets the task that was listed as `source` on the 0-based `line` to `checked`. The note may have
 * changed since: the line counts when it still is `source`, else the one line that is. A task that
 * somebody else already set to `checked` leaves the text as it is. Throws when the line cannot be
 * told for sure, so no other line is ever written.
 */
export function checkTask(text: string, line: number, source: string, checked: boolean): string {
  // The index reads the first line without the byte order mark.
  const lines = text.split("\n").map((l) => l.replace(/^﻿/, "").trimEnd());
  const wanted = source.trimEnd();
  const shape = taskShape(wanted);
  const only = (found: number[]) => (found.length === 1 ? found[0] : undefined);
  const where = (test: (l: string) => boolean) => lines.flatMap((l, i) => (test(l) ? [i] : []));
  const same = where((l) => l === wanted);
  let at = lines[line] === wanted ? line : only(same);
  // No line is `source` any more: its checkbox may have been changed.
  if (at === undefined && same.length === 0) {
    const alike = where((l) => taskShape(l) === shape);
    at = alike.includes(line) ? line : only(alike);
  }
  if (at === undefined)
    throw new Error(
      $localize`:@@tasks.check.changed:The note changed: the task was not found in it.`,
    );
  return setTaskState(text, at, checked) ?? text;
}
