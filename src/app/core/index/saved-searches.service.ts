import { DestroyRef, Injectable, effect, inject, signal, untracked } from "@angular/core";

import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { ShellService } from "../shell/shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { IndexService } from "./index.service";
import { SearchService } from "./search.service";

/** The file of the saved searches, relative to the vault. */
export const SEARCHES_PATH = ".nixe/searches.json";

/** A query of the Search view under a name; keys Nixe does not know are kept. */
export interface SavedSearch {
  readonly name: string;
  readonly query: string;
  readonly [key: string]: unknown;
}

/** The whole file: the searches, and every other top-level key kept as it was. */
export interface SavedSearchFile {
  readonly searches: readonly SavedSearch[];
  readonly [key: string]: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSavedSearch(value: unknown): value is SavedSearch {
  return isObject(value) && typeof value["name"] === "string" && typeof value["query"] === "string";
}

/** Reads the text of the file; a missing one is empty. Throws the reason when it is not valid. */
export function parseSearches(text: string | null): SavedSearchFile {
  if (text === null) return { searches: [] };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(
      /^(<{7}|>{7})/m.test(text)
        ? $localize`:Why the saved searches cannot be read@@searches.invalid.conflict:the file has Git conflict markers`
        : $localize`:Why the saved searches cannot be read@@searches.invalid.json:the file is not valid JSON`,
    );
  }
  const searches = isObject(json) ? (json["searches"] ?? []) : null;
  if (!isObject(json) || !Array.isArray(searches) || !searches.every(isSavedSearch))
    throw new Error(
      $localize`:Why the saved searches cannot be read@@searches.invalid.shape:the file is not a list of names and queries`,
    );
  return { ...json, searches };
}

/** What makes two names the same one. */
function nameKey(name: string): string {
  return name.trim().normalize("NFC").toLowerCase();
}

/** The file with `query` under `name`; a search that has the name already gets the query. */
export function withSearch(file: SavedSearchFile, name: string, query: string): SavedSearchFile {
  const key = nameKey(name);
  const existing = file.searches.find((s) => nameKey(s.name) === key);
  return {
    ...file,
    searches: [
      ...file.searches.filter((s) => nameKey(s.name) !== key),
      existing ? { ...existing, query } : { name: name.trim(), query },
    ],
  };
}

/** The file with `name` renamed to `next`; null when another search has that name. */
export function withRenamed(
  file: SavedSearchFile,
  name: string,
  next: string,
): SavedSearchFile | null {
  const key = nameKey(next);
  if (file.searches.some((s) => s.name !== name && nameKey(s.name) === key)) return null;
  return {
    ...file,
    searches: file.searches.map((s) => (s.name === name ? { ...s, name: next.trim() } : s)),
  };
}

/** How a rename ended; `failed` has shown its notice. */
export type RenameResult = "renamed" | "taken" | "failed";

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The text of the file, sorted by name in the same way on every device, so that Git merges it well. */
export function serializeSearches(file: SavedSearchFile): string {
  const searches = [...file.searches].sort(
    (a, b) => compare(nameKey(a.name), nameKey(b.name)) || compare(a.name, b.name),
  );
  return `${JSON.stringify({ ...file, searches }, null, 2)}\n`;
}

/**
 * The saved searches of the open vault (#1221), kept in `.nixe/searches.json`. A file that cannot be
 * read or is not valid is never overwritten.
 */
@Injectable({ providedIn: "root" })
export class SavedSearchesService {
  private readonly workspace = inject(WorkspaceService);
  private readonly index = inject(IndexService);
  private readonly search = inject(SearchService);
  private readonly shell = inject(ShellService);

  /** The searches of the vault by name. */
  readonly searches = signal<readonly SavedSearch[]>([]);
  readonly notice = signal<string | null>(null);
  /** True while the Search view asks for the name of a search to save. */
  readonly naming = signal(false);

  private saving: Promise<unknown> = Promise.resolve();
  private generation = 0;

  constructor() {
    effect(() => {
      const root = this.workspace.vaultRoot();
      untracked(() => {
        this.searches.set([]);
        this.naming.set(false);
        void this.load(root);
      });
    });
    const stop = this.index.onChanges((changes) => {
      // A removed `.nixe/` is reported as the folder.
      const ours = (path?: string) => path === SEARCHES_PATH || path === ".nixe";
      if (changes.some((c) => ours(c.path) || ours(c.from)))
        void this.load(this.workspace.vaultRoot());
    });
    inject(DestroyRef).onDestroy(stop);
  }

  /** Opens the name field of the Search view; false when the search is empty. */
  askName(): boolean {
    if (!this.search.query().trim()) return false;
    this.shell.show("search");
    this.naming.set(true);
    return true;
  }

  /** Puts the query of a saved search into the Search view and runs it. */
  run(search: SavedSearch): void {
    this.shell.show("search");
    void this.search.setQuery(search.query);
    this.search.remember(search.query);
  }

  /** Saves a query under a name in the open vault; a failure shows as a notice. */
  async save(name: string, query: string): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root || !name.trim() || !query.trim()) return;
    await this.change(
      root,
      (file) => withSearch(file, name, query),
      (error) => $localize`:@@searches.notice.notSaved:Search not saved: ${error}:error:`,
    );
  }

  /** Renames the search `name`; a name another search has is refused. */
  async rename(name: string, next: string): Promise<RenameResult> {
    const root = this.workspace.vaultRoot();
    if (!root || !next.trim()) return "failed";
    let taken = false;
    const done = await this.change(
      root,
      (file) => {
        if (!file.searches.some((s) => s.name === name)) return null;
        const renamed = withRenamed(file, name, next);
        taken = renamed === null;
        return renamed;
      },
      (error) => $localize`:@@searches.notice.notRenamed:Search not renamed: ${error}:error:`,
    );
    if (taken) return "taken";
    return done ? "renamed" : "failed";
  }

  /** Deletes the search `name`; returns what puts it back, or null when nothing was deleted. */
  async remove(name: string): Promise<(() => Promise<void>) | null> {
    const root = this.workspace.vaultRoot();
    if (!root) return null;
    let removed: readonly SavedSearch[] = [];
    const done = await this.change(
      root,
      (file) => {
        removed = file.searches.filter((s) => s.name === name);
        if (removed.length === 0) return null;
        return { ...file, searches: file.searches.filter((s) => s.name !== name) };
      },
      (error) => $localize`:@@searches.notice.notDeleted:Search not deleted: ${error}:error:`,
    );
    return done && removed.length > 0 ? () => this.restore(root, removed) : null;
  }

  private async restore(root: string, removed: readonly SavedSearch[]): Promise<void> {
    // Another vault may be open meanwhile: the entry does not belong there.
    if (this.workspace.vaultRoot() !== root) return;
    const keys = new Set(removed.map((s) => nameKey(s.name)));
    await this.change(
      root,
      (file) => {
        // A search saved under the name since then is not overwritten.
        if (file.searches.some((s) => keys.has(nameKey(s.name))))
          throw new Error(
            $localize`:Why a deleted search is not put back@@searches.restore.taken:another search has the name now`,
          );
        return { ...file, searches: [...file.searches, ...removed] };
      },
      (error) => $localize`:@@searches.notice.notRestored:Search not restored: ${error}:error:`,
    );
  }

  /**
   * One change of the file after the ones before it. `edit` returns null to leave the file as it
   * is. False when the change failed; the notice says why.
   */
  private change(
    root: string,
    edit: (file: SavedSearchFile) => SavedSearchFile | null,
    failed: (error: string) => string,
  ): Promise<boolean> {
    const result = this.saving.then(async () => {
      try {
        // Read again: a Git sync may have brought entries the list does not have yet.
        const file = parseSearches(await backend.readVaultSearches(root));
        const next = edit(file);
        if (next) await backend.writeVaultSearches(root, serializeSearches(next));
        if (this.workspace.vaultRoot() === root) {
          // A read that started before the write is out of date.
          this.generation++;
          this.show(next ?? file);
        }
        return true;
      } catch (err) {
        console.warn("saved searches not changed", err);
        this.notice.set(failed(commandErrorMessage(err)));
        return false;
      }
    });
    this.saving = result;
    return result;
  }

  private async load(root: string | null): Promise<void> {
    const generation = ++this.generation;
    if (!root) return;
    try {
      const file = parseSearches(await backend.readVaultSearches(root));
      if (generation === this.generation) this.show(file);
    } catch (err) {
      if (generation !== this.generation) return;
      console.warn("saved searches unavailable", err);
      this.searches.set([]);
      this.notice.set(
        $localize`:@@searches.notice.unreadable:Saved searches of the vault are not readable and are left as they are: ${commandErrorMessage(err)}:error:`,
      );
    }
  }

  private show(file: SavedSearchFile): void {
    this.searches.set([...file.searches].sort((a, b) => a.name.localeCompare(b.name)));
  }
}
