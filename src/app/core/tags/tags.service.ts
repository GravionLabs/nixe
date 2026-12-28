import { Injectable, computed, inject, linkedSignal, signal } from "@angular/core";

import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { parseSearchQuery, tagOperator } from "../index/search-query";
import { SearchService, withOperator } from "../index/search.service";
import { ShellService } from "../shell/shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { tagTree, visibleTags } from "./tag-tree";
import type { TagNode } from "./tag-tree";

export type TagsState = "loading" | "error" | "ready";

/** The tags of the vault from the index as a tree, and the search for one of them (#2105). */
@Injectable({ providedIn: "root" })
export class TagsService {
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly shell = inject(ShellService);
  private readonly search = inject(SearchService);

  private readonly tree = signal<readonly TagNode[]>([]);
  /** The keys of the unfolded tags; kept while the vault stays open. */
  readonly unfolded = linkedSignal<string | null, ReadonlySet<string>>({
    source: () => this.workspace.vaultRoot(),
    computation: () => new Set<string>(),
  });
  /** The rows that show, in the order of the tree. */
  readonly rows = computed(() => visibleTags(this.tree(), this.unfolded()));

  /** The vault the tree was read from; null before the first answer. */
  private readonly readFrom = signal<string | null>(null);
  /** The vault whose last read failed. */
  private readonly failedFor = signal<string | null>(null);
  private request = 0;
  /** A read, or the new start of the index, is running. */
  readonly busy = signal(false);

  readonly state = computed<TagsState>(() => {
    const status = this.index.status().state;
    if (status === "error") return "error";
    if (status !== "ready") return "loading";
    const root = this.workspace.vaultRoot();
    if (root && this.failedFor() === root) return "error";
    return this.readFrom() === root ? "ready" : "loading";
  });

  /** Changes whenever the tags must be read again: the vault or what the index holds of it. */
  readonly key = computed(() =>
    [this.workspace.vaultRoot(), this.index.status().state, this.index.revision()].join("|"),
  );

  /** Reads the tags again; the rows stay until the answer is there. The newest request wins. */
  async refresh(): Promise<void> {
    const request = ++this.request;
    const root = this.workspace.vaultRoot();
    if (!root || this.index.status().state !== "ready") {
      this.clear();
      this.failedFor.set(null);
      this.busy.set(false);
      return;
    }
    this.busy.set(true);
    try {
      const rows = await backend.tagTree();
      if (request !== this.request || root !== this.workspace.vaultRoot()) return;
      this.tree.set(tagTree(rows));
      this.readFrom.set(root);
      this.failedFor.set(null);
    } catch {
      if (request !== this.request || root !== this.workspace.vaultRoot()) return;
      this.clear();
      this.failedFor.set(root);
    }
    this.busy.set(false);
  }

  /** After an error: starts a failed index again, otherwise reads the tags again. */
  async retry(): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root || this.index.status().state !== "error") return this.refresh();
    this.busy.set(true);
    try {
      await backend.indexStart(root);
    } catch {
      // The index stays failed, so the view keeps showing the error.
    } finally {
      this.busy.set(false);
    }
  }

  toggle(key: string): void {
    this.unfolded.update((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  /**
   * Opens the Search view with the notes of `tag`. With `add` the tag joins the query the search has
   * now, unless that already holds it.
   */
  openSearch(tag: string, add = false): void {
    const operator = tagOperator(tag);
    let query = operator;
    if (add) {
      const current = this.search.query();
      const wanted = parseSearchQuery(operator).tags[0]!;
      const holds = (text: string) => parseSearchQuery(text).tags.includes(wanted);
      query = current;
      if (!holds(current)) {
        query = withOperator(current, operator);
        // A quote left open would take the operator into its phrase.
        if (!holds(query)) query = withOperator(`${current.trimEnd()}"`, operator);
      }
    }
    this.shell.show("search");
    void this.search.setQuery(query);
    this.search.remember(query);
  }

  private clear(): void {
    this.tree.set([]);
    this.readFrom.set(null);
  }
}
