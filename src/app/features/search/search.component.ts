import type { ElementRef } from "@angular/core";
import {
  HxButton,
  HxCheckbox,
  HxField,
  HxInput,
  HxList,
  HxListRow,
  HxSelect,
  HxTooltip,
} from "@gravionlabs/helix-ui";
import {
  Component,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
  viewChild,
} from "@angular/core";

import { backend } from "../../core/file/backend";
import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import type { SearchHit, SearchSnippet } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { ReplaceService } from "../../core/index/replace.service";
import type { SavedSearch } from "../../core/index/saved-searches.service";
import { SavedSearchesService } from "../../core/index/saved-searches.service";
import type { SearchSort } from "../../core/index/search.service";
import {
  SEARCH_SORTS,
  SearchService,
  hitKey,
  segments,
  sortHits,
  withOperator,
} from "../../core/index/search.service";
import { joinPath } from "../../core/markdown/paths";
import { rootDirOf } from "../../core/workspace/reading-root";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { pluralForm } from "../../core/i18n/ui-locale";

const SORT_KEY = "nixe.search.sort";

/** The operators the help lists: what is inserted, and what it does. */
export function searchOperators(): readonly { insert: string; text: string }[] {
  return [
    {
      insert: "tag:#",
      text: $localize`:@@search.operator.tag:notes with a tag, nested tags included`,
    },
    {
      insert: "path:",
      text: $localize`:@@search.operator.path:notes in a folder, for example path:work/`,
    },
    { insert: '""', text: $localize`:@@search.operator.phrase:an exact phrase` },
  ];
}

/** Offered while the workspace has several folders. */
export function rootOperator(): { insert: string; text: string } {
  return {
    insert: "root:",
    text: $localize`:@@search.operator.root:notes of one folder of the workspace, for example root:Wiki`,
  };
}

function storedSort(): SearchSort {
  try {
    const value = localStorage.getItem(SORT_KEY);
    return SEARCH_SORTS.find((s) => s === value) ?? "relevance";
  } catch {
    return "relevance";
  }
}

function sortLabel(sort: SearchSort): string {
  switch (sort) {
    case "relevance":
      return $localize`:@@search.sort.relevance:Relevance`;
    case "name":
      return $localize`:@@search.sort.name:Name`;
    case "modified":
      return $localize`:@@search.sort.modified:Modified`;
  }
}

/** Left-hand search panel: results grouped by note, with highlighted snippets. */
@Component({
  selector: "app-search",
  imports: [HxList, HxListRow, HxButton, HxCheckbox, HxField, HxInput, HxSelect, HxTooltip],
  templateUrl: "./search.component.html",
  styleUrl: "./search.component.css",
})
export class SearchComponent {
  protected readonly search = inject(SearchService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  protected readonly replace = inject(ReplaceService);
  private readonly bookmarks = inject(BookmarksService);
  protected readonly saved = inject(SavedSearchesService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly doc = inject(DocumentService);

  readonly failed = output<string>();
  protected readonly segments = segments;
  private readonly input = viewChild<ElementRef<HTMLInputElement>>("input");
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>("searchName");
  /** True while the name field of *Save search* is shown. */
  protected readonly naming = computed(
    () => this.saved.naming() && this.search.query().trim() !== "",
  );
  /** What the name field starts with: the query at that time. */
  protected readonly initialName = computed(() =>
    this.naming() ? untracked(this.search.query) : "",
  );
  protected readonly nameError = signal<string | null>(null);
  protected readonly operators = computed(() =>
    this.workspaces.searchRoots() ? [...searchOperators(), rootOperator()] : searchOperators(),
  );
  protected readonly hitKey = hitKey;
  protected readonly sortOptions = SEARCH_SORTS.map((value) => ({
    value,
    label: sortLabel(value),
  }));
  protected readonly sort = signal<SearchSort>(storedSort());
  protected readonly helpOpen = signal(false);
  /** Paths of the notes whose snippets are folded away. */
  protected readonly collapsed = signal<ReadonlySet<string>>(new Set());
  protected readonly sorted = computed(() => sortHits(this.search.hits(), this.sort()));
  protected readonly allCollapsed = computed(() => {
    const hits = this.search.hits();
    return hits.length > 0 && hits.every((h) => this.collapsed().has(hitKey(h)));
  });

  constructor() {
    // Results follow the index: they are read again when it finishes or applies changes.
    effect(() => {
      this.search.key();
      untracked(() => void this.search.refresh());
    });
    // The diff follows the find text, the replacement and the options, and the index.
    effect(() => {
      this.replace.enabled();
      this.replace.replacement();
      this.replace.regex();
      this.replace.caseSensitive();
      this.replace.wholeWord();
      this.search.key();
      const query = this.search.query().trim();
      untracked(() => void this.replace.refresh(query));
    });
    // Showing the view puts the cursor into the field.
    effect(() => {
      const el = this.input()?.nativeElement;
      if (el) el.focus();
    });
    // The name field opens with the query, selected, so that typing replaces it.
    effect(() => {
      const el = this.nameInput()?.nativeElement;
      if (!el) return;
      untracked(() => {
        this.nameError.set(null);
        el.focus();
        el.select();
      });
    });
  }

  protected setSort(value: SearchSort): void {
    if (!SEARCH_SORTS.includes(value)) return;
    this.sort.set(value);
    try {
      localStorage.setItem(SORT_KEY, value);
    } catch {
      // The choice then only lasts for this session.
    }
  }

  protected toggleNote(path: string): void {
    const next = new Set(this.collapsed());
    if (!next.delete(path)) next.add(path);
    this.collapsed.set(next);
  }

  protected toggleAll(): void {
    this.collapsed.set(this.allCollapsed() ? new Set() : new Set(this.search.hits().map(hitKey)));
  }

  protected insertOperator(operator: string): void {
    void this.search.setQuery(withOperator(this.search.query(), operator));
    this.input()?.nativeElement.focus();
  }

  protected countLabel(): string {
    const hits = this.search.hits();
    const count = hits.reduce((n, h) => n + Math.max(h.matches, 1), 0);
    // $localize does not evaluate ICU at runtime: the plural is chosen here, one message per form.
    const results =
      pluralForm(count) === "one"
        ? $localize`:@@search.summary.result.one:${count}:count: result`
        : $localize`:@@search.summary.result.other:${count}:count: results`;
    const notes =
      pluralForm(hits.length) === "one"
        ? $localize`:@@search.summary.note.one:${hits.length}:count: note`
        : $localize`:@@search.summary.note.other:${hits.length}:count: notes`;
    return $localize`:@@search.summary:${results}:results: in ${notes}:notes:`;
  }

  protected toggleLabel(collapsed: boolean, path: string | null = null): string {
    if (path === null)
      return collapsed
        ? $localize`:@@search.results.expandAll:Expand all`
        : $localize`:@@search.results.collapseAll:Collapse all`;
    return collapsed
      ? $localize`:@@search.note.expand:Expand ${path}:path:`
      : $localize`:@@search.note.collapse:Collapse ${path}:path:`;
  }

  protected bookmarkSearch(): void {
    this.bookmarks.bookmarkSearch();
  }

  protected toggleNaming(): void {
    if (this.naming()) this.cancelNaming();
    else this.saved.askName();
  }

  protected saveSearch(event: Event, name: string): void {
    // Enter that ends an input method composition does not save.
    if ((event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    if (!name.trim()) {
      this.nameError.set(
        $localize`:Error of the name field of a saved search@@search.saved.nameEmpty:Enter a name.`,
      );
      return;
    }
    this.cancelNaming();
    void this.saved.save(name, this.search.query());
  }

  protected cancelNaming(event?: Event): void {
    // Escape only closes the name field, not what is around it (the drawer of the phone).
    event?.stopPropagation();
    event?.preventDefault();
    this.saved.naming.set(false);
    this.input()?.nativeElement.focus();
  }

  protected runSaved(search: SavedSearch): void {
    this.saved.run(search);
    // The list goes away with the empty field: the focus must not go with it.
    this.input()?.nativeElement.focus();
  }

  protected onReplacement(event: Event): void {
    this.replace.replacement.set((event.target as HTMLInputElement).value);
  }

  protected async applyReplace(): Promise<void> {
    try {
      await this.replace.apply(this.search.query().trim());
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected onInput(event: Event): void {
    const query = (event.target as HTMLInputElement).value;
    if (!query.trim()) this.saved.naming.set(false);
    void this.search.setQuery(query);
  }

  /** The result of the open note. */
  protected isCurrent(hit: SearchHit): boolean {
    const root = hit.rootPath ?? this.workspace.vaultRoot();
    return !!root && this.doc.path() === joinPath(root, hit.path);
  }

  protected openHit(hit: SearchHit, snippet?: SearchSnippet, pin = false): Promise<void> {
    if (hit.highlight) return this.openHighlight(hit, hit.highlight, pin);
    return this.open(hit.rootPath ?? null, hit.path, snippet?.line ?? null, pin);
  }

  /**
   * Opens the source of a highlight at the passage (#828): a book and a PDF (#829) jump to it
   * through the id; a saved link opens without the jump until its reader takes it. A source that is gone or
   * outside the roots opens the highlight file itself.
   */
  private async openHighlight(
    hit: SearchHit,
    highlight: NonNullable<SearchHit["highlight"]>,
    pin: boolean,
  ): Promise<void> {
    try {
      const dir = rootDirOf(
        highlight.root,
        this.workspace.vaultRoot(),
        this.workspace.extraRoots(),
      );
      const source = dir ? joinPath(dir, highlight.path) : null;
      if (source && (await backend.pathExists(source))) {
        if (highlight.kind === "epub") {
          await this.tabs.openEpub(source, { highlight: highlight.id });
        } else if (highlight.kind === "pdf") {
          await this.tabs.openPdf(source, { highlight: highlight.id });
        } else {
          await this.open(null, highlight.path, null, pin, dir);
        }
        return;
      }
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
      return;
    }
    await this.open(hit.rootPath ?? null, hit.path, null, pin);
  }

  private async open(
    rootPath: string | null,
    rel: string,
    line: number | null,
    pin = false,
    dir: string | null = null,
  ): Promise<void> {
    const root = dir ?? rootPath ?? this.workspace.vaultRoot();
    if (!root) return;
    try {
      if (pin) await this.tabs.openPinned(joinPath(root, rel), { line });
      else await this.tabs.openPreview(joinPath(root, rel), { line });
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
