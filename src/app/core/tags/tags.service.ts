import { Injectable, computed, inject, linkedSignal, signal } from "@angular/core";

import { backend } from "../file/backend";
import { uiLocale } from "../i18n/ui-locale";
import { IndexService } from "../index/index.service";
import { parseSearchQuery, tagOperator } from "../index/search-query";
import { SearchService, withOperator } from "../index/search.service";
import { ShellService } from "../shell/shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import {
  TAG_SORTS,
  filterTags,
  findTag,
  sortTags,
  tagNeedle,
  tagTree,
  unfoldedAfterRename,
  visibleTags,
} from "./tag-tree";
import type { TagNode, TagSort } from "./tag-tree";

export type TagsState = "loading" | "error" | "ready";

const SORT_KEY = "nixe.tags.sort";

function storedSort(): TagSort {
  try {
    const value = localStorage.getItem(SORT_KEY);
    return TAG_SORTS.find((sort) => sort === value) ?? "name";
  } catch {
    return "name";
  }
}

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
  private readonly order = signal<TagSort>(storedSort());
  /** The chosen order; kept across restarts. */
  readonly sort = this.order.asReadonly();
  /** The text of the filter field; kept while the vault stays open. */
  readonly text = linkedSignal<string | null, string>({
    source: () => this.workspace.vaultRoot(),
    computation: () => "",
  });
  /** The filter narrows the tree; its parents are then unfolded, whatever `unfolded` says. */
  readonly filtering = computed(() => tagNeedle(this.text()) !== "");
  private readonly shown = computed(() =>
    sortTags(filterTags(this.tree(), this.text()), this.sort(), uiLocale()),
  );
  /** The keys of the tags that show their nested ones. */
  readonly open = computed<ReadonlySet<string>>(() => {
    if (!this.filtering()) return this.unfolded();
    const keys = (list: readonly TagNode[]): string[] =>
      list.flatMap((node) => [node.key, ...keys(node.children)]);
    return new Set(keys(this.shown()));
  });
  /** The rows that show, in the chosen order. */
  readonly rows = computed(() => visibleTags(this.shown(), this.open()));
  /** The vault has no tag at all, whatever the filter says. */
  readonly empty = computed(() => this.tree().length === 0);

  /** A renamed tag that takes the focus once it shows; the view clears it. Keys of the tree. */
  readonly renamed = linkedSignal<string | null, { from: string; to: string } | null>({
    source: () => this.workspace.vaultRoot(),
    computation: () => null,
  });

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

  setSort(sort: TagSort): void {
    this.order.set(sort);
    try {
      localStorage.setItem(SORT_KEY, sort);
    } catch {
      // The choice then only lasts for this session.
    }
  }

  /** Folds or unfolds a tag; not while the filter has text, which holds all parents open. */
  toggle(key: string): void {
    if (this.filtering()) return;
    this.unfolded.update((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  /** The tag named `tag`, without regard to case, whether it shows or not. */
  find(tag: string): TagNode | undefined {
    return findTag(this.tree(), tag);
  }

  /**
   * After the rename of `from` to `to`: its branch stays unfolded, and the view gives it the focus
   * once the index lists it. A filter that would hide it is emptied.
   */
  follow(from: string, to: string): void {
    this.unfolded.update((keys) => unfoldedAfterRename(keys, from, to));
    if (!to.toLowerCase().includes(tagNeedle(this.text()))) this.text.set("");
    this.renamed.set({ from: from.toLowerCase(), to: to.toLowerCase() });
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
        // An open quote or group would take the operator into it.
        const { closer } = parseSearchQuery(current);
        const closed = closer ? `${current.trimEnd()}${closer}` : current;
        query = withOperator(closed, operator);
        // A last `OR` would join the operator: in a group it stays a word.
        if (!holds(query)) query = withOperator(`(${closed.trimEnd()})`, operator);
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
