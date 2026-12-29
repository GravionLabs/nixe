import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";

import { commandErrorMessage, commandErrorOf } from "../i18n/command-error";
import type { SearchHit } from "../file/backend";
import { backend } from "../file/backend";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { IndexService } from "./index.service";

export type SearchState = "idle" | "loading" | "error" | "ready";

/** How many queries of the session are kept. */
const RECENT_LIMIT = 10;

/** Vault-wide search over the index; one query at a time, the newest one wins. */
@Injectable({ providedIn: "root" })
export class SearchService {
  private readonly index = inject(IndexService);
  private readonly workspaces = inject(WorkspacesService);

  readonly query = signal("");
  readonly hits = signal<SearchHit[]>([]);
  /** What the last search failed with. */
  private readonly failure = signal<{ error: unknown } | null>(null);
  private request = 0;
  /** The queries of the session, newest first (#1224); in memory only. */
  readonly recent = signal<readonly string[]>([]);

  readonly state = computed<SearchState>(() => {
    const status = this.index.status().state;
    if (status === "error" || this.failure()) return "error";
    if (status !== "ready") return "loading";
    return this.query().trim() ? "ready" : "idle";
  });

  /** The message of a failure of the search itself; a missing index has none. */
  readonly problem = computed(() => {
    const error = this.failure()?.error;
    if (this.index.status().state === "error") return null;
    const code = commandErrorOf(error)?.code;
    const named = code === "search-too-long" || code === "invalid-search";
    return named ? commandErrorMessage(error) : null;
  });

  /** Changes whenever the results must be read again: the index finished or was updated. */
  readonly key = computed(() =>
    [
      this.index.status().state,
      this.index.revision(),
      this.workspaces.indexRevision(),
      this.workspaces.searchRoots()?.length ?? 0,
    ].join("|"),
  );

  constructor() {
    const workspace = inject(WorkspaceService);
    let root = untracked(workspace.vaultRoot);
    // The recent queries belong to the vault they ran in.
    effect(() => {
      const next = workspace.vaultRoot();
      if (next === root) return;
      root = next;
      untracked(() => this.clearRecent());
    });
  }

  /** Puts a query at the top of the recent ones; an empty one is ignored. */
  remember(query = this.query()): void {
    const text = query.trim();
    if (!text) return;
    this.recent.update((all) => [text, ...all.filter((q) => q !== text)].slice(0, RECENT_LIMIT));
  }

  clearRecent(): void {
    this.recent.set([]);
  }

  /** Sets the query to run, when there is one. */
  openWith(query?: string): void {
    if (query !== undefined) void this.setQuery(query);
  }

  async setQuery(query: string): Promise<void> {
    this.query.set(query);
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const request = ++this.request;
    const query = this.query().trim();
    if (!query || this.index.status().state !== "ready") {
      this.hits.set([]);
      this.failure.set(null);
      return;
    }
    try {
      const roots = this.workspaces.searchRoots();
      const hits = roots
        ? await backend.searchWorkspace(roots, query)
        : await backend.searchNotes(query);
      if (request !== this.request) return;
      this.hits.set(hits);
      this.failure.set(null);
    } catch (error) {
      if (request !== this.request) return;
      this.hits.set([]);
      this.failure.set({ error });
    }
  }
}

export type SearchSort = "relevance" | "name" | "modified";

export const SEARCH_SORTS: readonly SearchSort[] = ["relevance", "name", "modified"];

/** Identifies a hit across the roots of a workspace: two roots can hold the same path. */
export function hitKey(hit: SearchHit): string {
  return `${hit.rootPath ?? ""}|${hit.path}`;
}

/** The hits in the chosen order; relevance keeps the order of the backend. */
export function sortHits(hits: SearchHit[], sort: SearchSort): SearchHit[] {
  if (sort === "name")
    return [...hits].sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
  if (sort === "modified")
    return [...hits].sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
  return hits;
}

/** Appends an operator to a query, separated by a space. */
export function withOperator(query: string, operator: string): string {
  const base = query.trimEnd();
  return base ? `${base} ${operator}` : operator;
}

export interface Segment {
  text: string;
  match: boolean;
}

/** Splits a snippet at the \u0001 … \u0002 markers the backend puts around matches. */
export function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let match = false;
  // oxlint-disable-next-line no-control-regex -- \u0001 and \u0002 are the match markers of the backend
  for (const part of text.split(/[\u0001\u0002]/u)) {
    // split drops the separators, so the kind alternates: text, match, text, …
    if (part) out.push({ text: part, match });
    match = !match;
  }
  return out;
}
