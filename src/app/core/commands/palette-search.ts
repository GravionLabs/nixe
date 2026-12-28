// What the palette lists for a typed text: the groups of the search without a prefix, the ranking of
// the commands and the row Enter runs first. Pure; `PaletteService` brings the notes and commands.
import { hxFuzzyRank } from "@gravionlabs/helix-ui";

import type { TagCount } from "../file/backend";
import type { OutlineHeading } from "../outline/outline-core";
import type { SwitcherMatch } from "../switcher/fuzzy";
import { bestMatch, fileLabel, splitRootFilter, withoutChance } from "../switcher/fuzzy";
import type { TemplateEntry } from "../templates/template.service";
import { type Command, commandGroupLabel } from "./command-registry";

/** One entry of a second step of a command (`PaletteService.choose`). */
export interface PaletteChoice {
  label: string;
  /** The entry that is the state now: listed, not offered. */
  current?: boolean;
  run: () => unknown;
}

/** A command row. `label` is the name of its group, at the end of the row. */
export interface CommandItem {
  kind: "command";
  command: Command;
  section?: string;
  label?: string;
  scattered?: boolean;
}

/** A row of the list; `section` is the heading above it. */
export type PaletteItem =
  | { kind: "saveLink"; url: string }
  | { kind: "note"; match: SwitcherMatch; section?: string }
  | { kind: "createNote"; name: string; section?: string }
  | CommandItem
  | { kind: "heading"; heading: OutlineHeading }
  | { kind: "tag"; tag: TagCount }
  | { kind: "template"; entry: TemplateEntry }
  | { kind: "vault"; path: string }
  | { kind: "choice"; choice: PaletteChoice };

/** Filters by fuzzy match on `label`, best first; no text keeps the order. */
export function filterBy<T>(items: readonly T[], text: string, label: (item: T) => string): T[] {
  if (!text) return [...items];
  return hxFuzzyRank(items, text, label).map((m) => m.item);
}

/**
 * The commands matching `text`, best first; equal ones keep their order. A match of the title
 * ranks before one that needs the name of the group (`git` finds the group *Git*); scattered
 * matches are listed only when nothing is better.
 */
export function searchCommands(commands: readonly Command[], text: string): CommandItem[] {
  const matches = commands.flatMap((command) => {
    const label = commandGroupLabel(command.group);
    const title = bestMatch(text, [command.title]);
    const grouped = bestMatch(text, [`${label} ${command.title}`]);
    const byTitle = title !== null && (title.kind === "words" || grouped?.kind !== "words");
    const found = byTitle ? title : grouped;
    if (!found) return [];
    const scattered = found.kind === "scattered";
    return [{ command, label, scattered, byTitle, score: found.score }];
  });
  return withoutChance(matches, (m) => m.scattered)
    .sort((a, b) => Number(b.byTitle) - Number(a.byTitle) || b.score - a.score)
    .map(({ command, label, scattered }) => ({ kind: "command", command, label, scattered }));
}

/** True when one of `matches` is a note with the typed name (file name, path or alias). */
function hasNoteNamed(matches: readonly SwitcherMatch[], name: string): boolean {
  const wanted = name.toLowerCase();
  return matches.some(({ entry }) =>
    [fileLabel(entry.path), entry.path.replace(/\.md$/iu, ""), ...entry.aliases].some(
      (n) => n.toLowerCase() === wanted,
    ),
  );
}

/** Puts `section` above the first row. */
function headed(rows: readonly PaletteItem[], section: string): PaletteItem[] {
  return rows.map((row, i) => (i === 0 ? ({ ...row, section } as PaletteItem) : row));
}

export interface SearchInput {
  /** The text of the input, without a prefix. */
  text: string;
  /** The notes that match it, as `SwitcherService.search` lists them. */
  notes: readonly SwitcherMatch[];
  /** The available commands, in the order equal matches keep. */
  commands: readonly Command[];
  /** The text as a link to save, else null. */
  url: string | null;
}

/**
 * The list without a prefix. An empty text lists the notes. A text lists the notes and the commands
 * under their headings; the notes end with *Create note* when none has the typed name. A
 * `root:` filter is about notes only, and a URL is offered as a link instead of a note name.
 */
export function searchItems({ text, notes, commands, url }: SearchInput): PaletteItem[] {
  const noteRows: PaletteItem[] = notes.map((match) => ({ kind: "note", match }));
  const typed = text.trim();
  const links: PaletteItem[] = url ? [{ kind: "saveLink", url }] : [];
  if (!typed) return noteRows;
  const { roots, text: name } = splitRootFilter(typed);
  // The whole text becomes the name of the new note, filter included.
  if (!url && name && !hasNoteNamed(notes, name)) {
    noteRows.push({ kind: "createNote", name: typed });
  }
  return [
    ...links,
    ...headed(noteRows, $localize`:@@palette.section.notes:Notes`),
    ...headed(
      roots.length ? [] : searchCommands(commands, typed),
      $localize`:@@palette.section.commands:Commands`,
    ),
  ];
}

/**
 * The row that is selected before an arrow key is used: the first real match. *Create note* and
 * scattered matches give way to a later command or note that matches.
 */
export function firstChoice(items: readonly PaletteItem[]): number {
  const at = items.findIndex(
    (item) =>
      item.kind !== "createNote" &&
      !(item.kind === "note" && item.match.scattered) &&
      !(item.kind === "command" && item.scattered),
  );
  return Math.max(at, 0);
}
