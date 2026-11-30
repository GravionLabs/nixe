import type { ScriptInfo } from "../file/backend";

/** The folder of the scripts, relative to the vault root (ADR 0011 "Storage"). */
export const SCRIPTS_FOLDER = ".agents/scripts";

/** True for a changed path that can change the list of scripts. */
export function touchesScripts(path: string): boolean {
  return path === ".agents" || path === SCRIPTS_FOLDER || path.startsWith(`${SCRIPTS_FOLDER}/`);
}

/** Why a script cannot start as it is; null when it can, or when trusting it would let it. */
export function startRefusal(script: ScriptInfo): string | null {
  if (script.blocked !== null) return script.blocked;
  if (script.trust === "trusted" && !script.runnable) return script.reason;
  return null;
}

/** The second text of the palette row and the tooltip: why it cannot run, else the description. */
export function scriptDetail(script: ScriptInfo): string | undefined {
  return startRefusal(script) ?? script.description ?? undefined;
}

/** Offsets and text of the selection of an editor. */
export interface Selection {
  start: number;
  end: number;
  text: string;
}

/** The only place `part` stands in `text`; -1 when it is not there or more than once. */
function onlyIndex(text: string, part: string): number {
  const at = text.indexOf(part);
  return at >= 0 && text.indexOf(part, at + 1) < 0 ? at : -1;
}

/**
 * Where the selection of `before` stands in `now`, when its text is unchanged; null when it was
 * changed or cannot be told from another place with the same text. Text typed elsewhere may have
 * moved it.
 */
export function findSelection(before: string, selection: Selection, now: string): number | null {
  const { start, end, text } = selection;
  if (text === "") return null;
  if (now === before) return start;
  // The same text stood once at the start and stands once now.
  if (onlyIndex(before, text) === start) {
    const at = onlyIndex(now, text);
    if (at >= 0) return at;
  }
  // Else it counts only when everything before it, or everything from it on, is as it was.
  if (now.slice(0, end) === before.slice(0, end)) return start;
  const tail = before.slice(start);
  if (now.endsWith(tail)) return now.length - tail.length;
  return null;
}

/** `now` with the selection replaced by `replacement`; null when the selection changed. */
export function replaceSelection(
  before: string,
  selection: Selection,
  now: string,
  replacement: string,
): string | null {
  const at = findSelection(before, selection, now);
  if (at === null) return null;
  return now.slice(0, at) + replacement + now.slice(at + selection.text.length);
}
