import { signal } from "@angular/core";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { basename } from "../../core/markdown/paths";

/** What renaming needs of the vault: the rename path of the file tree (`VaultOpsService`). */
export interface BaseRenamer {
  rename(path: string, typed: string): Promise<string>;
}

/** The name of a `.base` file as it is edited: without the extension. */
export function baseStem(path: string): string {
  return basename(path).replace(/\.base$/iu, "");
}

/**
 * The inline rename of a base (#969), shared by the tab and the Bases view: which entry is being
 * edited, why a name was refused, and the commit that goes through the rename of the file tree
 * (links and embeds are rewritten, the open tab follows). A refused name keeps the field open.
 */
export class BaseRename {
  /** Path of the base whose name is being edited; null when none. */
  readonly editing = signal<string | null>(null);
  /** Why the typed name was refused; null while it is not. */
  readonly error = signal<string | null>(null);
  private busy = false;

  constructor(private readonly renamer: () => BaseRenamer) {}

  begin(path: string): void {
    this.error.set(null);
    this.editing.set(path);
  }

  cancel(): void {
    this.error.set(null);
    this.editing.set(null);
  }

  /** Renames `path` to the typed name; true when the field can close. */
  async commit(path: string, typed: string): Promise<boolean> {
    if (this.busy || this.editing() !== path) return false;
    const stem = typed.trim().replace(/\.base$/iu, "");
    if (stem === baseStem(path)) {
      this.cancel();
      return true;
    }
    this.busy = true;
    try {
      if (!stem) throw new Error($localize`:@@base.rename.empty:The name cannot be empty.`);
      await this.renamer().rename(path, `${stem}.base`);
      this.cancel();
      return true;
    } catch (err) {
      this.error.set(commandErrorMessage(err));
      return false;
    } finally {
      this.busy = false;
    }
  }
}

/** A note with embeds or links of a view of a base, and the text it holds after the view is renamed. */
export interface ViewLinkChange {
  /** Vault-relative path of the note. */
  path: string;
  /** The text the note was read as; the write only replaces this text. */
  before: string;
  after: string;
  /** The number of links changed. */
  links: number;
}

/** A name that cannot be written after `#` in a link. */
export function isLinkableViewName(name: string): boolean {
  return !/[[\]|#\n\r]/u.test(name) && !name.startsWith("^");
}

/**
 * `text` with `![[Name.base#from]]` and `[[Name.base#from]]` on the given 1-based `lines` rewritten
 * to the view `to`; an alias and a path in front of the name stay. `file` is the name of the base
 * with its extension, so a link to another base on the same line is not touched.
 */
export function renameViewLinks(
  text: string,
  lines: readonly number[],
  file: string,
  from: string,
  to: string,
): { text: string; links: number } {
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(
    `(\\[\\[(?:[^\\]|#\\n]*/)?${escape(file)})#${escape(from)}(?=[|\\]])`,
    "giu",
  );
  const wanted = new Set(lines);
  let links = 0;
  const out = text.split("\n").map((line, i) =>
    wanted.has(i + 1)
      ? line.replace(pattern, (_, head: string) => {
          links++;
          return `${head}#${to}`;
        })
      : line,
  );
  return { text: out.join("\n"), links };
}

/** What renaming or deleting a view needs of the vault: the index and the files of the notes. */
export interface ViewLinkSource {
  /** The links that name the base `rel` (vault-relative). */
  backlinks(rel: string): Promise<{ source: string; heading: string | null; line: number }[]>;
  read(rel: string): Promise<string>;
}

/** The notes that name the view `name` of the base `rel` and what they hold after it is `to`. */
export async function planViewRename(
  source: ViewLinkSource,
  rel: string,
  name: string,
  to: string,
): Promise<ViewLinkChange[]> {
  const links = (await source.backlinks(rel)).filter((l) => l.heading === name);
  const byNote = new Map<string, number[]>();
  for (const link of links)
    byNote.set(link.source, [...(byNote.get(link.source) ?? []), link.line]);
  const changes: ViewLinkChange[] = [];
  for (const [path, lines] of byNote) {
    const before = await source.read(path);
    const { text, links: count } = renameViewLinks(before, lines, basename(rel), name, to);
    if (count > 0) changes.push({ path, before, after: text, links: count });
  }
  return changes;
}

/** The notes that embed or link the view `name` of the base `rel`. */
export async function notesOfView(
  source: ViewLinkSource,
  rel: string,
  name: string,
): Promise<string[]> {
  const links = (await source.backlinks(rel)).filter((l) => l.heading === name);
  return [...new Set(links.map((l) => l.source))];
}
