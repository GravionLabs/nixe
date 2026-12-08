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

  private saving: Promise<void> = Promise.resolve();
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
  }

  /** Saves a query under a name in the open vault; a failure shows as a notice. */
  save(name: string, query: string): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root || !name.trim() || !query.trim()) return Promise.resolve();
    this.saving = this.saving.then(async () => {
      try {
        // Read again: a Git sync may have brought entries the list does not have yet.
        const text = await backend.readVaultSearches(root);
        const file = withSearch(parseSearches(text), name, query);
        await backend.writeVaultSearches(root, serializeSearches(file));
        if (this.workspace.vaultRoot() !== root) return;
        // A read that started before the write is out of date.
        this.generation++;
        this.show(file);
      } catch (err) {
        console.warn("search not saved", err);
        this.notice.set(
          $localize`:@@searches.notice.notSaved:Search not saved: ${commandErrorMessage(err)}:error:`,
        );
      }
    });
    return this.saving;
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
