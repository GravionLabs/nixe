import type { Command } from "../commands/command-registry";

/** The stored entry that separates two groups of toolbar buttons (#1553). */
export const TOOLBAR_SEPARATOR = "|";

/** The buttons of the toolbar of a new installation, as command ids and separators in their order (#1213, #1553). */
export const DEFAULT_TOOLBAR_COMMANDS: readonly string[] = [
  "bookmark-note",
  TOOLBAR_SEPARATOR,
  "new-note",
  "daily-note",
  TOOLBAR_SEPARATOR,
  "toggle-terminal",
];

/** The default before #1553: a stored list equal to it was never changed and gets the new default. */
const DEFAULT_BEFORE_SEPARATORS: readonly string[] = [
  "new-note",
  "daily-note",
  "bookmark-note",
  "toggle-terminal",
];

/**
 * The stored toolbar entries: strings in their order, a command id once, a separator as often as it stands; the
 * untouched old default becomes the new one. Anything that is no list gives the default.
 */
export function sanitizeToolbarCommands(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_TOOLBAR_COMMANDS];
  const seen = new Set<string>();
  const ids = value.filter((v): v is string => {
    if (typeof v !== "string" || v === "") return false;
    if (v === TOOLBAR_SEPARATOR) return true;
    if (seen.has(v)) return false;
    seen.add(v);
    return true;
  });
  const untouched =
    ids.length === DEFAULT_BEFORE_SEPARATORS.length &&
    ids.every((id, i) => id === DEFAULT_BEFORE_SEPARATORS[i]);
  return untouched ? [...DEFAULT_TOOLBAR_COMMANDS] : ids;
}

/** The commands with an icon to draw, by id. */
function drawable(commands: readonly Command[]): Map<string, Command> {
  return new Map(commands.filter((c) => c.icon).map((c) => [c.id, c]));
}

/**
 * The commands of the stored toolbar ids, in their order. A separator, an id without a command, or one whose command
 * has no icon to draw, is left out; a duplicate counts once.
 */
export function toolbarButtons(ids: readonly string[], commands: readonly Command[]): Command[] {
  return toolbarGroups(ids, commands).map((button) => button.command);
}

/** A button of the toolbar; `divided` when a separator stands before it. */
export interface ToolbarButton {
  command: Command;
  divided: boolean;
}

/**
 * The buttons of the stored toolbar ids, each with the separator before it: separators in a row count once, one at
 * the end is dropped, one at the start parts the first button from the controls before the list.
 */
export function toolbarGroups(
  ids: readonly string[],
  commands: readonly Command[],
): ToolbarButton[] {
  const byId = drawable(commands);
  const seen = new Set<string>();
  const buttons: ToolbarButton[] = [];
  let divided = false;
  for (const id of ids) {
    if (id === TOOLBAR_SEPARATOR) {
      divided = true;
      continue;
    }
    const command = byId.get(id);
    if (!command || seen.has(id)) continue;
    seen.add(id);
    buttons.push({ command, divided });
    divided = false;
  }
  return buttons;
}

/** An entry of the settings row: a command, or a separator (`command` null). */
export interface ToolbarEntry {
  /** Unique in the list: the command id, or `|` and the number of the separator, counted from 1. */
  key: string;
  /** The position in the stored ids. */
  index: number;
  command: Command | null;
}

/** The entries of the stored ids that the settings row lists: the known commands (once) and every separator. */
export function toolbarEntries(
  ids: readonly string[],
  commands: readonly Command[],
): ToolbarEntry[] {
  const byId = drawable(commands);
  const seen = new Set<string>();
  const entries: ToolbarEntry[] = [];
  let separators = 0;
  ids.forEach((id, index) => {
    if (id === TOOLBAR_SEPARATOR) {
      entries.push({ key: `${TOOLBAR_SEPARATOR}${++separators}`, index, command: null });
      return;
    }
    const command = byId.get(id);
    if (!command || seen.has(id)) return;
    seen.add(id);
    entries.push({ key: id, index, command });
  });
  return entries;
}
