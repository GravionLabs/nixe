import {
  Component,
  ElementRef,
  DestroyRef,
  Injector,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import type { HxColumn } from "@gravionlabs/helix-ui";
import {
  HxButton,
  HxDataTable,
  HxColumnHeader,
  HxInput,
  HxListbox,
  HxMessage,
  HxMenu,
  HxPopover,
  HxSelectButton,
  HxTableBody,
  HxToggleButton,
  HxTooltip,
} from "@gravionlabs/helix-ui";

import { OpenerService } from "../../core/dialog/opener.service";
import { BASE_BLOCK } from "./base-block";
import { BaseCardsComponent } from "./base-cards.component";
import { BaseCellComponent } from "./base-cell.component";
import { BaseCellEdits } from "./base-cell-edits";
import { BaseColumnArrange } from "./base-column-arrange";
import { BaseColumnPicker } from "./base-column-picker";
import { BaseCovers } from "./base-covers";
import { BaseEmbed } from "./base-embed";
import { baseFilters, baseFormulas, baseSort } from "./base-edit-read";
import { BaseFilterBarComponent } from "./base-filter-bar.component";
import { BaseFiltering } from "./base-filtering";
import { BaseNoteNaming } from "./base-note-naming";
import { BaseRename, baseStem } from "./base-rename";
import { FILE_NAME, viewRows } from "./base-rows";
import type { ViewRow } from "./base-rows";
import { BaseSorting } from "./base-sorting";
import { onRequest } from "./base-source-requests";
import { BaseSourceComponent } from "./base-source.component";
import { baseText } from "./base-texts";
import { BaseValueComponent } from "./base-value.component";
import { namedView, shownView } from "./base-view-choice";
import { BaseViews } from "./base-views";
import { BaseWriter, typedYaml } from "./base-writer";
import { BaseSourceService } from "../../core/editor/base-source.service";
import type { BaseResult, BaseView } from "../../core/file/backend";
import { backend } from "../../core/file/backend";
import { NoteEditService } from "../../core/file/note-edit.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { IndexService } from "../../core/index/index.service";
import { CloseCoordinatorService } from "../../core/shell/close-coordinator.service";
import { ReaderTabsService } from "../../core/links/reader-tabs.service";
import {
  basename,
  isBasePath,
  isMarkdownPath,
  isReaderPath,
  joinPath,
} from "../../core/markdown/paths";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";

/**
 * A base: the tab of a `.base` file, a ```base block of a note or an embed of a `.base` file in one,
 * in the reading view or the live preview. The core answers its view from the index.
 */
@Component({
  selector: "app-base",
  imports: [
    BaseCardsComponent,
    BaseCellComponent,
    BaseFilterBarComponent,
    BaseSourceComponent,
    BaseValueComponent,
    HxDataTable,
    HxSelectButton,
    HxTableBody,
    HxButton,
    HxColumnHeader,
    HxInput,
    HxListbox,
    HxMessage,
    HxMenu,
    HxPopover,
    HxToggleButton,
    HxTooltip,
  ],
  templateUrl: "./base.component.html",
  styleUrl: "./base.component.css",
  host: {
    "[class.embedded]": "!!block",
    "[class.column-dragging]": "arrange.dragFrom() !== null",
    "(keydown.f2)": "beginRename()",
    // Shift on the click of a header adds a sort entry.
    "(pointerdown)": "sorting.rememberShift($event); arrange.press($event)",
    "(keydown)": "sorting.rememberShift($event)",
  },
})
export class BaseComponent {
  /** Null in the tab of a `.base` file. */
  protected readonly block = inject(BASE_BLOCK, { optional: true });
  private readonly tab = this.block ? null : inject(CURRENT_TAB);
  /** The file `this` refers to: the note of the block, else the base file. */
  private readonly file = computed(() => (this.tab ? this.tab.base() : this.block!.note));
  private readonly choice = this.tab ? this.tab.baseChoice : this.block!.choice;
  /** The YAML of the file of the tab and its unsaved edits; null for a base in a note. */
  protected readonly source = this.block ? null : inject(BaseSourceService);
  /** The tab shows the YAML instead of the view. */
  protected readonly editingSource = computed(() => this.source?.editing() ?? false);
  private readonly opener = inject(OpenerService);
  private readonly index = inject(IndexService);
  private readonly notes = inject(NoteEditService);
  private readonly settings = inject(SettingsService);
  private readonly tabs = inject(TabsService);
  private readonly readers = inject(ReaderTabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly ops = inject(VaultOpsService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>("nameInput");
  private readonly noteInput = viewChild<ElementRef<HTMLInputElement>>("noteInput");

  /** The inline rename of the base of the tab (#969); a base in a note is not renamed here. */
  protected readonly rename = new BaseRename(() => this.ops);
  protected readonly stem = baseStem;
  protected readonly stemOf = (path: string): string => basename(path).replace(/\.md$/iu, "");

  /** Double click or F2 on the name in the header edits it. */
  protected beginRename(): void {
    const file = this.file();
    if (!this.block && file) this.rename.begin(file);
  }

  protected commitRename(file: string, input: HTMLInputElement): Promise<boolean> {
    return this.rename.commit(file, input.value);
  }

  protected readonly embed = new BaseEmbed(this.block, this.workspace, this.tabs);

  protected readonly name = computed(() => {
    if (!this.block) return basename(this.file() ?? "");
    return this.embed.name() ?? baseText.name();
  });
  /** The last answered table; null while loading and after a failure. */
  protected readonly result = signal<BaseResult | null>(null);
  protected readonly error = signal<string | null>(null);

  /** All views of the file, also while the shown one cannot be read. */
  protected readonly views = signal<BaseView[]>([]);
  /** The index of the shown view in `views`. */
  protected readonly active = signal<number | null>(null);
  protected readonly columns = computed<HxColumn[]>(() =>
    (this.result()?.columns ?? []).map((c, i) => ({
      field: `c${i}`,
      header: c.label,
      sortable: true,
    })),
  );
  /**
   * The shown view lists only the file name, so it has no `order` of its own: the hint says how to
   * extend the base. Not in a note, and not while the YAML is edited.
   */
  protected readonly showHint = computed(() => {
    const columns = this.result()?.columns ?? [];
    return (
      !this.block && !this.editingSource() && columns.length === 1 && columns[0]!.id === FILE_NAME
    );
  });
  /**
   * The **+** at the end of the table header adds a column to the shown view (#1015): only in the
   * tab of a `.base` file, and not in a cards view.
   */
  protected readonly canAddColumn = computed(() => {
    const result = this.result();
    return !this.block && !this.editingSource() && !!result && !result.cards;
  });
  /** The header the **+** is drawn in: the last one. */
  protected readonly lastField = computed(() => this.columns().at(-1)?.field ?? "");
  protected readonly text = baseText;
  private readonly writer = new BaseWriter(() => this.file(), this.source);
  protected readonly columnFailure = this.writer.columnFailure;
  protected readonly picker = new BaseColumnPicker(this.result, this.active, this.writer);
  protected readonly filtering = new BaseFiltering(
    () => this.workspace.vaultRoot(),
    this.active,
    this.writer,
  );
  /** **Filter** in the header (#1017): in the tab of a `.base` file, not in a note. */
  protected readonly canFilter = computed(
    () => !this.block && !this.editingSource() && this.file() !== null,
  );
  protected readonly arrange = new BaseColumnArrange(
    this.element.nativeElement,
    this.canAddColumn,
    this.result,
    this.active,
    this.writer,
  );
  protected readonly sorting = new BaseSorting(
    this.element.nativeElement,
    this.columns,
    this.result,
    this.active,
    this.choice,
    computed(() => !this.block && !this.editingSource()),
    this.arrange,
    this.writer,
  );
  protected readonly covers = new BaseCovers(() => this.workspace.vaultRoot());
  protected readonly cellEdits = new BaseCellEdits(
    () => this.workspace.vaultRoot(),
    this.notes,
    this.tabs.notice,
    () => this.forget(),
  );
  protected readonly noteNaming = new BaseNoteNaming(
    () => this.file(),
    () => this.workspace.vaultRoot(),
    this.source,
    this.active,
    this.ops,
    this.tabs.notice,
  );
  protected readonly viewAdmin = new BaseViews({
    views: this.views,
    active: this.active,
    choice: this.choice,
    result: this.result,
    error: this.error,
    notice: this.tabs.notice,
    canEdit: computed(
      () => !this.block && !!this.source && !this.editingSource() && this.file() !== null,
    ),
    file: () => this.file(),
    vaultRoot: () => this.workspace.vaultRoot(),
    writer: this.writer,
    element: this.element.nativeElement,
    injector: inject(Injector),
  });
  protected readonly rows = computed<ViewRow[]>(() => {
    const result = this.result();
    if (!result) return [];
    // The reading view shows the values; they are edited in a base tab or the live preview.
    const readOnly = this.block !== null && !this.block.editable;
    return viewRows(result, this.cellEdits.edited(), readOnly);
  });

  /**
   * Changes whenever the table must be read again: another file or vault, index updates (vault
   * changes).
   */
  private readonly key = computed(() =>
    [
      this.file(),
      this.embed.file(),
      JSON.stringify(this.choice()),
      this.workspace.vaultRoot(),
      this.index.status().state,
      this.index.revision(),
      this.editingSource(),
      this.source?.saved() ?? 0,
      this.writer.written(),
    ].join("\n"),
  );
  /** Counts the queries: only the answer of the newest one is shown. */
  private request = 0;
  private shown: string | null = null;

  constructor() {
    const source = this.source;
    // The window closes only after the typed YAML is written.
    const unlistenClose = source
      ? inject(CloseCoordinatorService).register(() => this.settle(source))
      : undefined;
    inject(DestroyRef).onDestroy(() => {
      this.request++; // An answer that arrives after the component is gone is dropped.
      unlistenClose?.();
      this.arrange.cancel();
      // The tab closes or another one is shown: the typed YAML is written.
      if (this.source) void this.settle(this.source);
    });
    effect(() => {
      // A new base (#1014) asks for its name once.
      const file = this.file();
      if (!this.tab?.baseNaming() || !file) return;
      untracked(() => {
        this.tab!.baseNaming.set(false);
        this.rename.begin(file);
      });
    });
    if (source) {
      // The command "New note in this base".
      onRequest(source.newNoteRequests, () => void this.noteNaming.create());
      // The command "Toggle filters of the base".
      onRequest(source.filterToggleRequests, () => {
        if (this.canFilter()) void this.filtering.toggle();
      });
    }
    for (const field of [this.nameInput, this.noteInput]) {
      effect(() => {
        const input = field()?.nativeElement;
        if (!input) return;
        input.focus();
        input.select();
      });
    }
    effect(() => {
      this.key();
      untracked(() => void this.refresh());
    });
  }

  /**
   * Writes the typed YAML before the tab is left or closed. A failed write or the copy of a
   * conflict is told by the app, as for a note: the tab may be gone by now.
   */
  private async settle(source: BaseSourceService): Promise<void> {
    const message = await source.settle();
    if (message !== null) this.tabs.notice.set(message);
  }

  /** The name of the toggle (label and `aria-label`); inputs cannot be marked in the template. */
  protected readonly editLabel = $localize`:@@base.edit:Edit base`;

  /** The toggle of the tab: between the view and the YAML. A failure is shown in the tab. */
  protected async toggleSource(): Promise<void> {
    const path = this.file();
    if (!this.source || path === null) return;
    try {
      await this.source.toggle(path);
    } catch (err) {
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  private async refresh(): Promise<void> {
    const request = ++this.request;
    const path = this.file();
    const embedded = this.embed.file();
    const source = this.source;
    // While the YAML is shown the view is not: a change on disk only reaches the editor.
    if (source?.editing()) {
      await source.checkDisk();
      return;
    }
    // The table of another file is not shown while this one is read.
    const shown = `${path}\n${embedded}`;
    if (shown !== this.shown) {
      this.result.set(null);
      this.error.set(null);
      this.cellEdits.clear();
      this.views.set([]);
      this.active.set(null);
      this.filtering.filters.set({ base: undefined, view: undefined });
      this.shown = shown;
    }
    const key = this.key();
    const kept = this.block?.answer?.current;
    if (kept && kept.key === key) {
      this.views.set(kept.views);
      this.active.set(kept.active);
      this.result.set(kept.result);
      this.error.set(kept.error);
      return;
    }
    // A tab without a base has nothing to show; a block of an unsaved note is outside the vault.
    if (path === null && !this.block) return;
    // Only the notes of the vault are indexed here: a base of another root would list the wrong ones.
    const root = this.workspace.vaultRoot();
    const prefix = root === null ? null : `${root.replace(/\/$/, "")}/`;
    if (path === null || prefix === null || !path.startsWith(prefix)) {
      this.result.set(null);
      this.error.set(baseText.outsideVault());
      return;
    }
    const state = this.index.status().state;
    if (state !== "ready") {
      this.result.set(null);
      this.error.set(state === "error" ? baseText.indexUnavailable() : null);
      return;
    }
    if (this.embed.target && !embedded) {
      if (embedded === null) this.missing(baseText.notFound(this.embed.target.note));
      return;
    }
    try {
      let source: string;
      if (this.block && "source" in this.block) source = this.block.source;
      else {
        const typed = await typedYaml(this.source, path);
        if (typed !== null) source = typed;
        else {
          source = await backend.readTextFile(embedded ? joinPath(root!, embedded) : path);
          if (!this.block && request === this.request) this.writer.read = { path, text: source };
        }
      }
      if (request !== this.request) return;
      if (!this.block) this.picker.formulas.set(baseFormulas(source));
      const views = await backend.baseViews(source);
      if (request !== this.request) return;
      let { view, sort } = this.choice();
      const named = view ? null : this.embed.view;
      const index = named === null ? shownView(views, view) : namedView(views, named);
      // The chosen view is gone: its sort does not apply to the one shown instead.
      // Unnamed views can only be told apart by their place.
      const moved = view?.name === null && index !== view.index;
      if (view && (index === null || views[index]?.name !== view.name || moved)) {
        this.choice.set({ view: null, sort: null });
        sort = null;
      }
      this.views.set(views);
      this.active.set(index);
      this.sorting.viewSort.set(this.block ? [] : baseSort(source, index ?? 0));
      if (!this.block) this.filtering.filters.set(baseFilters(source, index ?? 0));
      if (named !== null && index === null) {
        this.result.set(null);
        this.error.set(baseText.viewNotFound(named, embedded));
        this.keep(key);
        return;
      }
      const result = await backend.baseQuery(source, index, sort, path.slice(prefix.length));
      if (request !== this.request) return;
      this.covers.reset();
      this.result.set(result);
      this.cellEdits.dropWritten();
      this.error.set(null);
      this.keep(key);
    } catch (err) {
      // The command log has the failure already (`loggedInvoke`).
      if (request !== this.request) return;
      this.result.set(null);
      this.error.set(commandErrorMessage(err));
      this.keep(key);
    }
  }

  private keep(key: string): void {
    const answer = this.block?.answer;
    if (!answer) return;
    answer.current = {
      key,
      views: this.views(),
      active: this.active(),
      result: this.result(),
      error: this.error(),
    };
  }

  /** The kept answer may hold a value from before an edit. */
  private forget(): void {
    if (this.block?.answer) this.block.answer.current = null;
  }

  /** Shows why there is no base, without the views of the one shown before. */
  private missing(message: string): void {
    this.views.set([]);
    this.active.set(null);
    this.result.set(null);
    this.error.set(message);
  }

  /** Opens a web, mail or phone address of a link outside the app. */
  protected async openExternal(url: string): Promise<void> {
    try {
      await this.opener.openUrl(url);
    } catch (err) {
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  /**
   * Opens the file of a row or the note of a link beside the table, which stays, as the file tree
   * does: a book in the reader, a PDF in the PDF tab, a base in its tab, a note as a preview. Any
   * other file opens in the app of the system, like a link to it in a note.
   */
  protected async open(rel: string): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root) return;
    const path = joinPath(root, rel);
    try {
      if (isReaderPath(path)) await this.readers.open(path);
      else if (isBasePath(path)) this.tabs.openBase(path);
      else if (!isMarkdownPath(path)) await backend.openFile(path);
      else if (this.settings.previewTabs()) await this.tabs.openPreview(path);
      else await this.tabs.openInNewTab(path);
    } catch (err) {
      // Opening switches the tab, so this component may be gone: the notice goes to the app.
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }
}
