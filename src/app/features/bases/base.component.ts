import { NgTemplateOutlet } from "@angular/common";
import {
  Component,
  ElementRef,
  DestroyRef,
  InjectionToken,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import type { WritableSignal } from "@angular/core";
import type { HxColumn, HxLazyLoadEvent } from "@gravionlabs/helix-ui";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import {
  HxButton,
  HxCheckbox,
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
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";

import { baseFilters, baseFormulas, baseSort, editBase, propertyColumn } from "./base-edit";
import type { BaseEdit, BaseEditRefusal, SortEntry } from "./base-edit";
import { filtersText, readFilters } from "./base-filter";
import type { FilterCondition } from "./base-filter";
import { BaseFilterBarComponent } from "./base-filter-bar.component";
import type { FilterProperty } from "./base-filter-bar.component";
import { newNotePlan, newNoteText } from "./base-new-note";
import {
  BaseRename,
  baseStem,
  isLinkableViewName,
  notesOfView,
  planViewRename,
} from "./base-rename";
import type { ViewLinkSource } from "./base-rename";
import { BaseSourceService } from "../../core/editor/base-source.service";
import type {
  BaseCell,
  BaseCover,
  BaseGroup,
  BaseLink,
  BaseResult,
  BaseView,
} from "../../core/file/backend";
import { backend } from "../../core/file/backend";
import { NoteEditService } from "../../core/file/note-edit.service";
import { IndexService } from "../../core/index/index.service";
import {
  basename,
  isBasePath,
  isEpubPath,
  isPdfPath,
  isMarkdownPath,
  joinPath,
} from "../../core/markdown/paths";
import type { PropertyChange } from "../../core/markdown/property-change";
import { parseWikilinkTarget, resolveWikilink } from "../../core/markdown/wikilink-resolver";
import { SettingsService } from "../../core/settings/settings.service";
import type { BaseChoice } from "../../core/tabs/tabs.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BaseCellComponent } from "./base-cell.component";
import { BaseSourceComponent } from "./base-source.component";
import { cellEditor, cellOfValue, type CellEditor } from "./cell-edit";
import { cellText } from "./cell-text";
import { coverImage } from "./cover-image";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** The column whose cells open the file of the row. */
const FILE_NAME = "file.name";

/** The `file.` fields a column can show (bases/expr.rs `Field`). */
const FILE_FIELDS = [
  "name",
  "basename",
  "path",
  "folder",
  "ext",
  "size",
  "ctime",
  "mtime",
  "tags",
  "links",
  "embeds",
  "backlinks",
  "properties",
].map((field) => `file.${field}`);

/** An entry of the list of the **+** in the table header: what it shows and what `order` gets. */
interface ColumnOption {
  label: string;
  value: string;
}

interface ViewCell {
  text: string;
  /** Set for a checkbox property: the cell shows a box instead of the text. */
  checked: boolean | null;
  /** The file a click opens, relative to the vault: a note, or the file of the row. */
  note: string | null;
  /** The address a click opens outside the app. */
  url: string | null;
  /** The cell could not be evaluated; the text says why. */
  failed: boolean;
  /** Set for a cell of a note property that can be edited in the table. */
  edit: CellEdit | null;
}

interface CellEdit {
  editor: CellEditor;
  property: string;
  label: string;
  value: unknown;
}

/** A value that was edited in the table and that the shown result does not hold yet. */
interface Edited {
  value: unknown;
  /** The writes that are under way. */
  pending: number;
}

const editKey = (path: string, property: string): string => `${path}\n${property}`;

/** What the cover box of a card shows; both are null for the placeholder. */
interface ViewCover {
  image: string | null;
  color: string | null;
}

/** A row of the table or a card: a file of the vault, or the heading of a group. */
interface ViewRow {
  key: string;
  /** Set for the heading of a group. */
  group: { label: string; value: string; count: number } | null;
  cells: ViewCell[];
  /** The file of the row, relative to the vault; empty for a heading. */
  path: string;
  /** The name of the note without its extension, of another file with it: the title of its card. */
  title: string;
  /** The values a card lists: every column but the name of the note, which is its title. */
  properties: { label: string; cell: ViewCell }[];
  cover: BaseCover | null;
}

/** A base shown in a note: a ```base block, or an embed of a `.base` file. */
export type BaseBlock = (
  | {
      /** The YAML of the base. */
      source: string;
    }
  | {
      /** The target of the embed: `File.base` or `File.base#View name`. */
      embed: string;
    }
) & {
  /** The note that embeds the base, as an absolute path: `this` in its expressions. */
  note: string | null;
  /** The view and sort chosen in the block. */
  choice: WritableSignal<BaseChoice>;
  /** The cells of its table can be edited (the live preview); else the values are read-only. */
  editable?: boolean;
  /** Holds the last answer, which a block drawn again shows while nothing changed. */
  answer?: { current: KeptAnswer | null };
};

/** What a base showed for `key`: the file, the choice and the state of the vault index. */
export interface KeptAnswer {
  key: string;
  views: BaseView[];
  active: number | null;
  result: BaseResult | null;
  error: string | null;
}

/** Provided to a `BaseComponent` that shows a base in a note instead of the file of its tab. */
export const BASE_BLOCK = new InjectionToken<BaseBlock>("BASE_BLOCK");

/**
 * A base: the tab of a `.base` file, a ```base block of a note or an embed of a `.base` file in one,
 * in the reading view or the live preview.
 * The core answers its view from the index.
 */
@Component({
  selector: "app-base",
  imports: [
    BaseCellComponent,
    BaseFilterBarComponent,
    BaseSourceComponent,
    HxDataTable,
    HxSelectButton,
    HxTableBody,
    NgTemplateOutlet,
    HxButton,
    HxCheckbox,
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
    "[class.column-dragging]": "dragFrom() !== null",
    "(keydown.f2)": "beginRename()",
    // Shift on the click of a header adds a sort entry.
    "(pointerdown)": "rememberShift($event); columnPress($event)",
    "(keydown)": "rememberShift($event)",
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
  private readonly index = inject(IndexService);
  private readonly notes = inject(NoteEditService);
  private readonly settings = inject(SettingsService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly ops = inject(VaultOpsService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>("nameInput");
  private readonly noteInput = viewChild<ElementRef<HTMLInputElement>>("noteInput");

  /** The note created from the base (#1019), relative to the vault, while its name is typed. */
  protected readonly naming = signal<string | null>(null);
  protected readonly namingError = signal<string | null>(null);
  /** The note that may not show in the base, with the reason it is not known to. */
  protected readonly unmatched = signal<string | null>(null);
  private namingBusy = false;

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

  /** The file and view an embed names; null for a tab and a ```base block. */
  private readonly embed =
    this.block && "embed" in this.block ? parseWikilinkTarget(this.block.embed) : null;
  /** The view an embed names, also one that starts with `^`. */
  private readonly embedView =
    this.embed?.heading ?? (this.embed?.block ? `^${this.embed.block}` : null);
  /**
   * The `.base` file of an embed, relative to the vault, resolved like a link. Null when there is
   * none, undefined while the files of the vault are not listed yet.
   */
  private readonly embedded = computed(() => {
    if (!this.embed) return undefined;
    const files = this.workspace.vaultFiles();
    if (!files) return undefined;
    return resolveWikilink(this.embed.note, files.filter(isBasePath));
  });

  protected readonly name = computed(() => {
    if (!this.block) return basename(this.file() ?? "");
    return this.embed ? basename(this.embed.note) : "Base";
  });
  /** The last answered table; null while loading and after a failure. */
  protected readonly result = signal<BaseResult | null>(null);
  protected readonly error = signal<string | null>(null);

  /** All views of the file, also while the shown one cannot be read. */
  protected readonly views = signal<BaseView[]>([]);
  /** The index of the shown view in `views`. */
  protected readonly active = signal<number | null>(null);
  protected readonly viewOptions = computed(() =>
    this.views().map((view, index) => ({ index, label: view.name ?? `View ${index + 1}` })),
  );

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
  protected readonly addColumnLabel = $localize`:@@base.column.add:Add column`;
  protected readonly filterLabel = $localize`:@@base.column.filter:Filter`;
  protected readonly noColumnLabel = $localize`:@@base.column.none:No more columns`;
  /** The property names of the notes, most used first; loaded when the list opens. */
  private readonly vaultProperties = signal<string[]>([]);
  /** The formulas of the shown base. */
  private readonly formulas = signal<string[]>([]);
  /** What `order` can get: properties, `file.` fields and formulas, without the shown columns. */
  protected readonly columnOptions = computed<ColumnOption[]>(() => {
    const columns = this.result()?.columns ?? [];
    const ids = new Set(columns.map((c) => c.id));
    const properties = new Set(
      columns.flatMap((c) => (c.property ? [c.property.toLowerCase()] : [])),
    );
    const options: ColumnOption[] = [
      ...this.vaultProperties()
        .filter((name) => !properties.has(name.toLowerCase()))
        .map((name) => ({ label: name, value: propertyColumn(name) })),
      ...FILE_FIELDS.map((field) => ({ label: field, value: field })),
      ...this.formulas().map((name) => ({ label: `formula.${name}`, value: `formula.${name}` })),
    ];
    return options.filter(
      (option, i) =>
        !ids.has(option.value) &&
        !ids.has(formulaBracketed(option.value)) &&
        options.findIndex((o) => o.value === option.value) === i,
    );
  });
  /** Why the last column was not added; shown with **Edit base**. */
  protected readonly columnFailure = signal<string | null>(null);
  /** Counts the columns written to the file, so the view reads it again. */
  private readonly written = signal(0);
  /** The text of the tab's file the shown view was read from: a write replaces only this text. */
  private read: { path: string; text: string } | null = null;

  /** The **+**: opens the list of the columns that can be added. */
  protected async openColumns(event: Event, picker: HxPopover): Promise<void> {
    picker.toggle(event);
    try {
      const properties = await backend.properties();
      this.vaultProperties.set(properties.map((p) => p.name));
    } catch {
      // The command log has the failure already; the fields and formulas are still offered.
      this.vaultProperties.set([]);
    }
  }

  /** ArrowDown in the filter field moves to the list, where the arrows and Enter choose. */
  protected toList(event: Event, list: HxListbox): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    list.focus();
  }

  /**
   * Appends `column` to the `order` of the shown view. While the YAML editor of the tab holds the
   * text, the change goes into that text and is saved with it; else the file is written only while
   * it still holds what the view was read from.
   */
  protected async addColumn(column: unknown, picker: HxPopover, list: HxListbox): Promise<void> {
    picker.hide();
    // The list stays alive in the popover: it keeps no choice, so the same column can be chosen again.
    list.value.set(null);
    if (typeof column !== "string") return;
    await this.applyEdit({ kind: "addColumn", view: this.active() ?? 0, column });
  }

  /**
   * Writes `edit` to the file of the tab, or into the YAML editor while it holds the text. True
   * when the file (or the editor) holds the change.
   */
  private async applyEdit(edit: BaseEdit): Promise<boolean> {
    const path = this.file();
    const source = this.source;
    if (!source || path === null) return false;
    const what: Written =
      edit.kind === "hideColumn" || edit.kind === "moveColumn"
        ? "order"
        : edit.kind === "addColumn"
          ? "column"
          : edit.kind === "setSort"
            ? "sort"
            : edit.kind === "setFilters"
              ? "filter"
              : "view";
    this.columnFailure.set(null);
    const typed = source.path() === path ? source.text() : null;
    if (typed !== null) {
      const result = editBase(typed, edit);
      if ("refused" in result) return this.refused(result.refused, what);
      source.change(result.text);
      // A failed write or a conflict shows in the tab, as for typed YAML.
      await source.flush();
      this.written.update((n) => n + 1);
      return true;
    }
    let read: string;
    try {
      read = this.read?.path === path ? this.read.text : await backend.readTextFile(path);
    } catch (err) {
      this.columnFailure.set(notWritten(commandErrorMessage(err), what));
      return false;
    }
    const result = editBase(read, edit);
    if ("refused" in result) return this.refused(result.refused, what);
    let done = true;
    try {
      await backend.replaceTextFile(path, read, result.text);
      this.read = { path, text: result.text };
    } catch (err) {
      done = false;
      const disk = await backend.readTextFile(path).catch(() => null);
      this.columnFailure.set(
        disk !== null && disk !== read
          ? changedOnDisk(what)
          : notWritten(commandErrorMessage(err), what),
      );
      this.read = null;
    }
    this.written.update((n) => n + 1);
    return done;
  }

  private refused(reason: BaseEditRefusal, what: Written): false {
    this.columnFailure.set(
      what === "order"
        ? reason === "invalid"
          ? $localize`:@@base.order.invalid:The YAML of this base is not valid, so the columns were not changed. Fix it with Edit base.`
          : $localize`:@@base.order.unsupported:This base is written in a form that cannot be changed here safely, so the columns were not changed. Change them with Edit base.`
        : what === "view"
          ? reason === "invalid"
            ? $localize`:@@base.view.invalid:The YAML of this base is not valid, so the view was not changed. Fix it with Edit base.`
            : $localize`:@@base.view.unsupported:This base is written in a form that cannot be changed here safely, so the view was not changed. Change it with Edit base.`
          : what === "filter"
            ? reason === "invalid"
              ? $localize`:@@base.filter.invalid:The YAML of this base is not valid, so the filter was not saved. Fix it with Edit base.`
              : $localize`:@@base.filter.unsupported:This base is written in a form that cannot be changed here safely, so the filter was not saved. Change it with Edit base.`
            : what === "column"
              ? reason === "invalid"
                ? $localize`:@@base.column.invalid:The YAML of this base is not valid, so the column was not added. Fix it with Edit base.`
                : $localize`:@@base.column.unsupported:This base is written in a form that cannot be changed here safely, so the column was not added. Add it with Edit base.`
              : reason === "invalid"
                ? $localize`:@@base.sort.invalid:The YAML of this base is not valid, so the sort was not saved. Fix it with Edit base.`
                : $localize`:@@base.sort.unsupported:This base is written in a form that cannot be changed here safely, so the sort was not saved. Change it with Edit base.`,
    );
    return false;
  }

  /** The `filters` of the base and of the shown view as the file holds them; not in a note. */
  private readonly filters = signal<{ base: unknown; view: unknown }>({
    base: undefined,
    view: undefined,
  });
  /** The conditions of the shown view; null when the filter bar cannot read its `filters`. */
  protected readonly filterConditions = computed(() => readFilters(this.filters().view));
  protected readonly viewFiltersText = computed(() => {
    const view = this.filters().view;
    return view === undefined || view === null ? "" : filtersText(view);
  });
  protected readonly baseFiltersText = computed(() => {
    const base = this.filters().base;
    return base === undefined || base === null ? null : filtersText(base);
  });
  /** **Filter** in the header (#1017): in the tab of a `.base` file, not in a note. */
  protected readonly canFilter = computed(
    () => !this.block && !this.editingSource() && this.file() !== null,
  );
  protected readonly filtersOpen = signal(false);
  /** The folders and tags of the vault the rows of the bar offer; loaded when it opens. */
  protected readonly vaultFolders = signal<string[]>([]);
  protected readonly vaultTags = signal<string[]>([]);
  /** The properties of the notes the property rows of the bar offer; loaded when it opens. */
  protected readonly filterProperties = signal<FilterProperty[]>([]);
  /** The values of a property the value field of a property row offers (#1030). */
  protected readonly propertyValues = (name: string): Promise<string[]> =>
    backend
      .propertyValues(name)
      .then((values) => values.map((v) => v.value))
      .catch(() => []);

  /** **Filter**: shows or hides the bar, and lists the folders, tags and properties of the vault. */
  protected async toggleFilters(): Promise<void> {
    const open = !this.filtersOpen();
    this.filtersOpen.set(open);
    if (!open) return;
    const root = this.workspace.vaultRoot();
    // The command log has a failure already; the bar then offers what the rows name.
    const [folders, tags, properties] = await Promise.all([
      root === null ? [] : backend.listFolders(root).catch(() => []),
      backend.tags().catch(() => []),
      backend.properties().catch(() => []),
    ]);
    this.filterProperties.set(properties.map((p) => ({ name: p.name, type: p.type })));
    this.vaultFolders.set(folders);
    this.vaultTags.set(tags.map((t) => t.tag.replace(/^#/u, "")));
  }

  /** The rows of the bar changed: they are written as the `filters` of the shown view. */
  protected async setFilters(conditions: FilterCondition[]): Promise<void> {
    await this.applyEdit({ kind: "setFilters", view: this.active() ?? 0, conditions });
  }

  /** The sort the view of the file has; read with the file, not in a note. */
  private readonly viewSort = signal<SortEntry[]>([]);
  /** The sort of a header is written to the file: in the tab of a `.base` file, not in a note. */
  private readonly savesSort = computed(() => !this.block && !this.editingSource());
  private shiftKey = false;

  /** Remembers Shift for the click that follows: it adds a second sort entry. */
  protected rememberShift(event: KeyboardEvent | PointerEvent): void {
    this.shiftKey = event.shiftKey;
  }

  protected readonly sortMenuLabel = $localize`:@@base.sort.menu:Sort`;
  private readonly menuField = signal<string>("");
  /** The entries of the header menu of `menuField`. */
  protected readonly sortMenuItems = computed<HxMenuItem[]>(() => {
    const field = this.menuField();
    const index = this.columns().findIndex((c) => c.field === field);
    const count = this.columns().length;
    const arrange: HxMenuItem[] = this.canArrange()
      ? [
          { separator: true },
          {
            label: $localize`:@@base.column.moveLeft:Move left`,
            disabled: index < 1,
            command: () => this.moveColumn(index, index - 1),
          },
          {
            label: $localize`:@@base.column.moveRight:Move right`,
            disabled: index < 0 || index >= count - 1,
            command: () => this.moveColumn(index, index + 1),
          },
          {
            label: $localize`:@@base.column.hide:Hide column`,
            // The last column cannot be hidden.
            disabled: count < 2,
            command: () => this.hideColumn(index),
          },
        ]
      : [];
    return [
      {
        label: $localize`:@@base.sort.ascending:Sort ascending`,
        command: () => this.sortColumn(field, "ASC"),
      },
      {
        label: $localize`:@@base.sort.descending:Sort descending`,
        command: () => this.sortColumn(field, "DESC"),
      },
      {
        label: $localize`:@@base.sort.remove:Remove sort`,
        command: () => this.sortColumn(field, null),
      },
      ...arrange,
    ];
  });

  /** Columns are hidden and moved where they are added: in the tab of a `.base` file, not in cards. */
  protected readonly canArrange = this.canAddColumn;

  /**
   * Takes the shown column at `index` out of the `order` of the shown view. The entry is named by
   * the id of the column: `order` can hold entries the table does not show.
   */
  protected hideColumn(index: number): void {
    const column = this.result()?.columns[index]?.id;
    if (!this.canArrange() || column === undefined || this.columns().length < 2) return;
    void this.applyEdit({ kind: "hideColumn", view: this.active() ?? 0, column });
  }

  /** Moves the shown column at `from` to the place of the shown column at `to` in `order`. */
  protected moveColumn(from: number, to: number): void {
    const shown = this.result()?.columns ?? [];
    const column = shown[from]?.id;
    const target = shown[to]?.id;
    if (!this.canArrange() || from === to || column === undefined || target === undefined) return;
    void this.applyEdit({ kind: "moveColumn", view: this.active() ?? 0, column, to: target });
  }

  /** The column header the pointer is over while a header is dragged; null when none. */
  protected readonly dragOver = signal<number | null>(null);
  protected readonly dragFrom = signal<number | null>(null);
  private stopColumnDrag: (() => void) | null = null;

  /**
   * A press on a column header becomes a drag once the pointer moves: pointer events, as the drag of
   * a link (HTML5 drag and drop does not work on Windows while the window takes dropped files). The
   * release over another header moves the column there; Escape ends the drag.
   */
  protected columnPress(event: PointerEvent): void {
    const host: HTMLElement = this.element.nativeElement;
    if (!this.canArrange() || event.button !== 0 || event.pointerType === "touch") return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("button, a, input")) return;
    const headers = [...host.querySelectorAll<HTMLElement>("thead th")];
    const from = headers.findIndex((th) => th.contains(target));
    if (from < 0 || headers.length < 2) return;
    this.cancelColumnDrag();
    const listeners = new AbortController();
    const { signal: until } = listeners;
    const overAt = (x: number, y: number): number | null => {
      const th = document.elementFromPoint(x, y)?.closest("th");
      const at = th ? headers.indexOf(th) : -1;
      return at < 0 ? null : at;
    };
    const move = (e: PointerEvent): void => {
      const far = Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) >= 5;
      if (this.dragFrom() === null && !far) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      this.dragFrom.set(from);
      this.dragOver.set(overAt(e.clientX, e.clientY));
    };
    const up = (e: PointerEvent): void => {
      const dragged = this.dragFrom() !== null;
      const to = dragged ? overAt(e.clientX, e.clientY) : null;
      this.cancelColumnDrag();
      if (!dragged) return;
      // The release is no click: it must not sort the column it started on.
      const swallow = (c: Event): void => {
        c.preventDefault();
        c.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
      if (to !== null) this.moveColumn(from, to);
    };
    window.addEventListener("pointermove", move, { signal: until });
    window.addEventListener("pointerup", up, { signal: until });
    window.addEventListener("pointercancel", () => this.cancelColumnDrag(), { signal: until });
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") this.cancelColumnDrag();
      },
      { signal: until },
    );
    this.stopColumnDrag = () => listeners.abort();
  }

  protected cancelColumnDrag(): void {
    this.stopColumnDrag?.();
    this.stopColumnDrag = null;
    this.dragFrom.set(null);
    this.dragOver.set(null);
  }

  /** The right click (or the menu key) on a header opens its menu. */
  protected headerContextMenu(event: MouseEvent, menu: HxMenu): void {
    const host: HTMLElement = this.element.nativeElement;
    const target = event.target;
    if (!(target instanceof Element) || !target.closest("thead th")) return;
    const headers = [...host.querySelectorAll<HTMLElement>("thead th")];
    const at = headers.findIndex((th) => th.contains(target));
    const field = this.columns()[at]?.field;
    if (!field) return;
    event.preventDefault();
    this.menuField.set(field);
    menu.showAt({ x: event.clientX, y: event.clientY }, host);
  }

  protected openSortMenu(event: Event, field: string, menu: HxMenu): void {
    this.menuField.set(field);
    menu.toggle(event);
  }

  /** A choice of the header menu: sort the column ascending or descending, or remove the sort. */
  protected sortColumn(field: string, direction: SortEntry["direction"] | null): void {
    this.setSort(field, direction, false);
  }

  /**
   * Sorts the shown view by `field`: written to the file in a base tab (with Shift, as a second
   * entry), else a choice of the moment. `null` removes the sort of the view.
   */
  private setSort(field: string, direction: SortEntry["direction"] | null, add: boolean): void {
    const column = this.columns().findIndex((c) => c.field === field);
    const property = this.result()?.columns[column]?.id;
    if (!this.savesSort()) {
      this.choice.update((choice) => ({
        ...choice,
        sort: property && direction ? { property, direction } : null,
      }));
      return;
    }
    if (!property) return;
    const others = add ? this.viewSort().filter((entry) => entry.property !== property) : [];
    const sort = direction
      ? [...others, { property, direction }]
      : this.viewSort().filter((e) => e.property !== property);
    // Without Shift a click replaces the sort; Remove sort takes the column out of it.
    this.choice.update((choice) => ({ ...choice, sort: null }));
    void this.applyEdit({ kind: "setSort", view: this.active() ?? 0, sort });
  }

  /** The column the tab is sorted by after a click on its header. */
  protected readonly sortField = computed(() => {
    const sort = this.choice().sort ?? this.viewSort()[0];
    const column = this.result()?.columns.findIndex((c) => c.id === sort?.property) ?? -1;
    return column < 0 ? null : `c${column}`;
  });
  protected readonly sortOrder = computed(() =>
    (this.choice().sort ?? this.viewSort()[0])?.direction === "DESC" ? -1 : 1,
  );
  /** The addresses of the cover images that could not be loaded in the shown result. */
  private readonly failed = signal<ReadonlySet<string>>(new Set());
  /** By `editKey`. */
  private readonly edited = signal<ReadonlyMap<string, Edited>>(new Map());
  protected readonly rows = computed<ViewRow[]>(() => {
    const result = this.result();
    if (!result) return [];
    const edited = this.edited();
    const columnCells = result.columns.map((column, i) =>
      column.property ? result.rows.flatMap((row) => row.cells[i] ?? []) : [],
    );
    // The reading view shows the values; they are edited in a base tab or the live preview.
    const readOnly = this.block !== null && !this.block.editable;
    const rows: ViewRow[] = result.rows.map((row) => {
      const name = basename(row.path);
      const title = row.note ? name.replace(/\.[^.]*$/, "") : name;
      const cells = row.cells.map((cell, i) => {
        const column = result.columns[i];
        const property = column?.property;
        const change = property ? edited.get(editKey(row.path, property)) : undefined;
        const shown = change ? cellOfValue(change.value) : cell;
        const view = viewCell(shown, column?.id === FILE_NAME ? row.path : null);
        // A file that is no note has no properties to write.
        if (!column || !property || !row.note) return view;
        const editor = readOnly ? null : cellEditor(property, shown, columnCells[i] ?? []);
        if (editor) {
          const label = `${column.label} of ${title}`;
          view.edit = { editor, property, label, value: shown.value };
        }
        return view;
      });
      return {
        key: `note ${row.path}`,
        group: null,
        cells,
        path: row.path,
        title,
        properties: result.columns.flatMap((column, i) => {
          const cell = cells[i];
          return cell && column.id !== FILE_NAME ? [{ label: column.label, cell }] : [];
        }),
        cover: row.cover,
      };
    });
    const grouping = result.grouping;
    if (!grouping) return rows;
    let start = 0;
    return grouping.groups.flatMap((group, i) => [
      groupRow(grouping.label, group, i),
      ...rows.slice(start, (start += group.rows)),
    ]);
  });

  /**
   * Changes whenever the table must be read again: another file or vault, index updates (vault
   * changes).
   */
  private readonly key = computed(() =>
    [
      this.file(),
      this.embedded(),
      JSON.stringify(this.choice()),
      this.workspace.vaultRoot(),
      this.index.status().state,
      this.index.revision(),
      this.editingSource(),
      this.source?.saved() ?? 0,
      this.written(),
    ].join("\n"),
  );
  /** Counts the queries: only the answer of the newest one is shown. */
  private request = 0;
  private shown: string | null = null;
  private unlistenClose: (() => void) | undefined;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      // An answer that arrives after the component is gone is dropped.
      this.request++;
      this.destroyed = true;
      this.unlistenClose?.();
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
    if (this.source) {
      const source = this.source;
      // The command "New note in this base" counts up; a request made before this view existed is not run.
      let seen = untracked(() => source.newNoteRequests());
      effect(() => {
        const count = source.newNoteRequests();
        if (count === seen) return;
        seen = count;
        untracked(() => void this.createNote());
      });
      // The command "Toggle filters of the base" counts up, like the one above.
      let toggles = untracked(() => source.filterToggleRequests());
      effect(() => {
        const count = source.filterToggleRequests();
        if (count === toggles) return;
        toggles = count;
        untracked(() => {
          if (this.canFilter()) void this.toggleFilters();
        });
      });
    }
    effect(() => {
      const input = this.nameInput()?.nativeElement;
      if (!input) return;
      input.focus();
      input.select();
    });
    effect(() => {
      const input = this.noteInput()?.nativeElement;
      if (!input) return;
      input.focus();
      input.select();
    });
    effect(() => {
      this.key();
      untracked(() => void this.refresh());
    });
    if (this.source) void this.watchWindowClose(this.source);
  }

  private async watchWindowClose(source: BaseSourceService): Promise<void> {
    try {
      const unlisten = await getCurrentWindow().onCloseRequested(() => this.settle(source));
      if (this.destroyed) unlisten();
      else this.unlistenClose = unlisten;
    } catch {
      // No window API (tests, mobile): closing the tab still writes.
    }
  }

  /**
   * Writes the typed YAML before the tab is left or closed. A failed write or the copy of a
   * conflict is told by the app, as for a note: the tab may be gone by now.
   */
  private async settle(source: BaseSourceService): Promise<void> {
    const message = await source.settle();
    if (message !== null) this.tabs.notice.set(message);
  }

  /** The `.base` file an embed shows, absolute; null for a tab, a ```base block and a missing file. */
  protected readonly embeddedPath = computed(() => {
    const rel = this.embedded();
    const root = this.workspace.vaultRoot();
    return rel && root ? joinPath(root, rel) : null;
  });

  /** The action of an embed: its file opens in its tab in the YAML mode. */
  protected async editEmbedded(path: string): Promise<void> {
    try {
      await this.tabs.editBase(path);
    } catch (err) {
      // Opening switches the tab, so this component may be gone: the notice goes to the app.
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  /**
   * New note (#1019): a note in the folder and with the properties the filters of the base and of
   * the shown view ask for. Its name is typed in its row.
   */
  protected async createNote(): Promise<void> {
    const path = this.file();
    const root = this.workspace.vaultRoot();
    if (!this.source || path === null || !root) return;
    try {
      const text = (await this.typedYaml(path)) ?? (await backend.readTextFile(path));
      const plan = newNotePlan(text, this.active());
      const folder = plan.folder === null ? undefined : joinPath(root, plan.folder);
      const note = await this.ops.createNote(folder, { open: false });
      const front = newNoteText(plan.properties);
      if (front) await backend.replaceTextFile(note, "", front);
      const rel = note.slice(`${root.replace(/\/$/, "")}/`.length);
      this.namingError.set(null);
      this.naming.set(rel);
      this.unmatched.set(plan.partial ? rel : null);
    } catch (err) {
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  /** Renames the new note to the typed name; true when the field can close. */
  protected async commitNoteName(rel: string, input: HTMLInputElement): Promise<boolean> {
    const root = this.workspace.vaultRoot();
    if (this.namingBusy || this.naming() !== rel || !root) return false;
    const typed = input.value.trim();
    if (typed === basename(rel).replace(/\.md$/iu, "")) {
      this.naming.set(null);
      return true;
    }
    this.namingBusy = true;
    try {
      if (!typed) throw new Error($localize`:@@base.newNote.empty:The name cannot be empty.`);
      const to = await this.ops.rename(joinPath(root, rel), typed);
      if (this.unmatched() === rel)
        this.unmatched.set(to.slice(`${root.replace(/\/$/, "")}/`.length));
      this.naming.set(null);
      return true;
    } catch (err) {
      this.namingError.set(commandErrorMessage(err));
      return false;
    } finally {
      this.namingBusy = false;
    }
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
    const embedded = this.embedded();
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
      this.edited.set(new Map());
      this.views.set([]);
      this.active.set(null);
      this.filters.set({ base: undefined, view: undefined });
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
      this.error.set("Bases outside the open vault are not supported yet.");
      return;
    }
    const state = this.index.status().state;
    if (state !== "ready") {
      this.result.set(null);
      this.error.set(state === "error" ? "The vault index is not available." : null);
      return;
    }
    if (this.embed && !embedded) {
      if (embedded === null) this.missing(`Base not found: ${this.embed.note}`);
      return;
    }
    try {
      let source: string;
      if (this.block && "source" in this.block) source = this.block.source;
      else {
        const typed = await this.typedYaml(path);
        if (typed !== null) source = typed;
        else {
          source = await backend.readTextFile(embedded ? joinPath(root!, embedded) : path);
          if (!this.block && request === this.request) this.read = { path, text: source };
        }
      }
      if (request !== this.request) return;
      if (!this.block) this.formulas.set(baseFormulas(source));
      const views = await backend.baseViews(source);
      if (request !== this.request) return;
      let { view, sort } = this.choice();
      const named = view ? null : this.embedView;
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
      this.viewSort.set(this.block ? [] : baseSort(source, index ?? 0));
      if (!this.block) this.filters.set(baseFilters(source, index ?? 0));
      if (named !== null && index === null) {
        this.result.set(null);
        this.error.set(`View not found: ${named} in ${embedded}`);
        this.keep(key);
        return;
      }
      const result = await backend.baseQuery(source, index, sort, path.slice(prefix.length));
      if (request !== this.request) return;
      // An image that was missing may be there now.
      this.failed.set(new Set());
      this.result.set(result);
      // The result holds the stored values; those still being written stay as edited.
      this.edited.update((edited) => new Map([...edited].filter(([, e]) => e.pending > 0)));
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

  /**
   * The YAML of the tab's file once it was opened in the editor: also what could not be written,
   * so the view shows what was typed. Null for a base in a note and before the first edit.
   */
  private async typedYaml(path: string): Promise<string | null> {
    const source = this.source;
    if (!source || source.path() !== path) return null;
    await source.checkDisk();
    return source.text();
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

  /**
   * Writes an edited cell into its note. The new value shows at once; when it cannot be stored,
   * the old one comes back with the reason.
   */
  protected async edit(path: string, cell: CellEdit, change: PropertyChange): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root) return;
    const key = editKey(path, cell.property);
    const before = this.edited().get(key);
    this.setEdited(key, { value: change(cell.value), pending: (before?.pending ?? 0) + 1 });
    this.forget();
    try {
      const value = await this.notes.editProperty(joinPath(root, path), cell.property, change);
      const now = this.edited().get(key);
      if (!now) return;
      // A later edit of the cell is still being written: its value stays.
      const pending = now.pending - 1;
      this.setEdited(key, { value: pending ? now.value : value, pending });
    } catch (err) {
      const now = this.edited().get(key);
      if (now && now.pending > 1) this.setEdited(key, { ...now, pending: now.pending - 1 });
      else this.setEdited(key, before && !before.pending ? before : null);
      const reason = commandErrorMessage(err);
      const message = `${cell.label} was not changed: ${reason}`;
      console.error(message);
      // The tab may be another one by now: the notice goes to the app.
      this.tabs.notice.set(message);
    } finally {
      this.forget();
    }
  }

  private setEdited(key: string, value: Edited | null): void {
    this.edited.update((edited) => {
      const next = new Map(edited);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  }

  /** The cover of a card; an image of the vault loads like one in a note. */
  protected coverOf(cover: BaseCover | null): ViewCover {
    const root = this.workspace.vaultRoot();
    if (cover?.type === "color") return { image: null, color: cover.value };
    const image = coverImage(cover, root);
    return { image: image && !this.failed().has(image) ? image : null, color: null };
  }

  /** A cover image that cannot be loaded leaves the placeholder. */
  protected coverFailed(image: string): void {
    this.failed.update((failed) => new Set(failed).add(image));
  }

  /** Views are added, renamed, duplicated, switched and deleted in the tab of a `.base` file. */
  protected readonly canEditViews = computed(
    () => !this.block && !!this.source && !this.editingSource() && this.file() !== null,
  );
  /** The index of the view whose name is being edited; null when none. */
  protected readonly viewRenaming = signal<number | null>(null);
  protected readonly viewRenameError = signal<string | null>(null);
  private viewBusy = false;
  private readonly menuView = signal(0);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly viewMenuLabel = $localize`:@@base.view.menu:View menu`;
  protected readonly addViewLabel = $localize`:@@base.view.add:Add a view`;

  /** The entries of the menu of the view `menuView`. */
  protected readonly viewMenuItems = computed<HxMenuItem[]>(() => {
    const index = this.menuView();
    const cards = this.views()[index]?.type === "cards";
    return [
      {
        label: $localize`:@@base.view.rename:Rename`,
        command: () => this.beginViewRename(index),
      },
      {
        label: $localize`:@@base.view.duplicate:Duplicate`,
        command: () => void this.duplicateView(index),
      },
      cards
        ? {
            label: $localize`:@@base.view.showTable:Show as table`,
            command: () => void this.setViewType(index, "table"),
          }
        : {
            label: $localize`:@@base.view.showCards:Show as cards`,
            command: () => void this.setViewType(index, "cards"),
          },
      {
        label: $localize`:@@base.view.delete:Delete`,
        disabled: this.views().length < 2,
        command: () => void this.deleteView(index),
      },
    ];
  });

  /** The vault-relative path of the base of the tab. */
  private baseRel(): string | null {
    const path = this.file();
    const root = this.workspace.vaultRoot();
    const prefix = root ? `${root.replace(/\/$/, "")}/` : null;
    return path !== null && prefix && path.startsWith(prefix) ? path.slice(prefix.length) : null;
  }

  private readonly linkSource: ViewLinkSource = {
    backlinks: (rel) => backend.backlinks(rel),
    read: (rel) => backend.readTextFile(joinPath(this.workspace.vaultRoot() ?? "", rel)),
  };

  /** The label of view `index` as the switcher shows it. */
  private viewLabel(index: number): string {
    return this.views()[index]?.name ?? `View ${index + 1}`;
  }

  /** `View n` for the first n that no view has, from the number after the last view. */
  private freeName(stem: string, first: number): string {
    const names = new Set(this.views().map((_, i) => this.viewLabel(i)));
    let n = first;
    while (names.has(`${stem} ${n}`)) n++;
    return `${stem} ${n}`;
  }

  /** **+** of the switcher: a new table view with the `order` of the shown one, named in rename. */
  protected async addView(): Promise<void> {
    // A base without views shows one implicit view: the new one is the second.
    const index = Math.max(this.views().length, 1);
    const name = this.freeName("View", index + 1);
    if (!(await this.applyEdit({ kind: "addView", from: this.active() ?? 0, name }))) return;
    this.showNew(index, name);
    this.beginViewRename(index);
  }

  private showNew(index: number, name: string): void {
    this.result.set(null);
    this.error.set(null);
    this.active.set(index);
    this.choice.set({ view: { index, name }, sort: null });
  }

  protected beginViewRename(index: number): void {
    this.viewRenameError.set(null);
    this.viewRenaming.set(index);
    // The field is there after the next render: it takes the focus with its text selected.
    afterNextRender(
      () => {
        const input = this.host.nativeElement.querySelector<HTMLInputElement>(".view-rename input");
        input?.focus();
        input?.select();
      },
      { injector: this.injector },
    );
  }

  protected cancelViewRename(): void {
    this.viewRenameError.set(null);
    this.viewRenaming.set(null);
  }

  protected viewNameOf(index: number): string {
    return this.viewLabel(index);
  }

  /**
   * Renames view `index` to the typed name; the embeds and links of the view in other notes are
   * rewritten after the confirmation that lists them. True when the field can close.
   */
  protected async commitViewRename(index: number, input: HTMLInputElement): Promise<boolean> {
    if (this.viewBusy || this.viewRenaming() !== index) return false;
    const name = input.value.trim();
    const old = this.views()[index]?.name ?? null;
    if (name === this.viewLabel(index)) {
      this.cancelViewRename();
      return true;
    }
    this.viewBusy = true;
    try {
      if (!name) throw new Error($localize`:@@base.view.empty:The name cannot be empty.`);
      if (this.views().some((_, i) => i !== index && this.viewLabel(i) === name))
        throw new Error($localize`:@@base.view.taken:Another view has this name.`);
      const rel = this.baseRel();
      const changes =
        old !== null && rel !== null
          ? await planViewRename(this.linkSource, rel, old, name).catch(() => [])
          : [];
      if (changes.length > 0 && !isLinkableViewName(name))
        throw new Error(
          $localize`:@@base.view.unlinkable:A view that is embedded cannot have [ ] | # or a leading ^ in its name.`,
        );
      if (changes.length > 0 && !(await ask(this.relinkMessage(changes), this.relinkOptions())))
        return false;
      if (!(await this.applyEdit({ kind: "renameView", view: index, name }))) {
        this.cancelViewRename();
        return true;
      }
      const root = this.workspace.vaultRoot() ?? "";
      for (const change of changes) {
        try {
          await backend.replaceTextFile(joinPath(root, change.path), change.before, change.after);
        } catch (err) {
          this.tabs.notice.set(
            $localize`:@@base.view.relinkFailed:The links in ${change.path}:note: were not updated: ${commandErrorMessage(err)}:reason:`,
          );
        }
      }
      if (this.active() === index) this.choice.set({ view: { index, name }, sort: null });
      this.cancelViewRename();
      return true;
    } catch (err) {
      this.viewRenameError.set(commandErrorMessage(err));
      return false;
    } finally {
      this.viewBusy = false;
    }
  }

  private relinkMessage(changes: { path: string; links: number }[]): string {
    const shown = changes.slice(0, 10).map((c) => `• ${c.path} (${c.links})`);
    if (changes.length > shown.length)
      shown.push(
        $localize`:@@base.view.relink.more:… and ${changes.length - shown.length}:count: more`,
      );
    return $localize`:@@base.view.relink.message:Embeds and links of this view in ${changes.length}:count: note(s) will be updated:\n\n${shown.join("\n")}:list:`;
  }

  private relinkOptions(): { title: string; okLabel: string } {
    return {
      title: $localize`:@@base.view.relink.title:Rename view`,
      okLabel: $localize`:@@base.view.relink.ok:Rename`,
    };
  }

  /** A copy of view `index` after it, shown and named in rename. */
  protected async duplicateView(index: number): Promise<void> {
    const name = this.freeName(this.viewLabel(index), 2);
    if (!(await this.applyEdit({ kind: "duplicateView", view: index, name }))) return;
    this.showNew(index + 1, name);
    this.beginViewRename(index + 1);
  }

  protected async setViewType(index: number, type: "table" | "cards"): Promise<void> {
    await this.applyEdit({ kind: "setViewType", view: index, type });
  }

  /** Removes view `index`; a view that notes embed is named to the user first. */
  protected async deleteView(index: number): Promise<void> {
    if (this.views().length < 2) return;
    const name = this.views()[index]?.name ?? null;
    const rel = this.baseRel();
    const notes =
      name !== null && rel !== null
        ? await notesOfView(this.linkSource, rel, name).catch(() => [])
        : [];
    if (notes.length > 0) {
      const shown = notes.slice(0, 10).map((n) => `• ${n}`);
      if (notes.length > shown.length)
        shown.push(
          $localize`:@@base.view.relink.more:… and ${notes.length - shown.length}:count: more`,
        );
      const ok = await ask(
        $localize`:@@base.view.deleteEmbedded:The view ${name}:name: is embedded or linked in ${notes.length}:count: note(s). They will show it as missing.\n\n${shown.join("\n")}:list:`,
        {
          title: $localize`:@@base.view.deleteTitle:Delete view`,
          okLabel: $localize`:@@base.view.delete:Delete`,
        },
      );
      if (!ok) return;
    }
    if (!(await this.applyEdit({ kind: "deleteView", view: index }))) return;
    // The first view is shown instead, as for a view that is gone.
    this.choice.set({ view: null, sort: null });
  }

  /** A right click on a view of the switcher opens its menu there. */
  protected viewContextMenu(event: MouseEvent, menu: HxMenu): void {
    const host = event.currentTarget as HTMLElement;
    if (!this.canEditViews()) return;
    const buttons = [...host.querySelectorAll<HTMLElement>("button, [role='radio']")];
    const hit = buttons.findIndex((b) => b.contains(event.target as Node));
    event.preventDefault();
    this.menuView.set(hit < 0 ? (this.active() ?? 0) : hit);
    menu.showAt({ x: event.clientX, y: event.clientY }, host);
  }

  /** The menu key (or Shift+F10) on the switcher opens the menu of the shown view. */
  protected viewMenuKey(event: KeyboardEvent, menu: HxMenu): void {
    const host = event.currentTarget as HTMLElement;
    if (
      !this.canEditViews() ||
      (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
    )
      return;
    event.preventDefault();
    const target = (event.target as HTMLElement | null)?.closest("button, [role='radio']");
    const rect = (target ?? host).getBoundingClientRect();
    this.menuView.set(this.active() ?? 0);
    menu.showAt({ x: rect.left, y: rect.bottom }, target ?? host);
  }

  /** The … button after the switcher: the menu of the shown view. */
  protected openViewMenu(event: Event, menu: HxMenu): void {
    this.menuView.set(this.active() ?? 0);
    menu.toggle(event);
  }

  /** Shows another view in this tab, with its own sort. */
  protected show(index: number): void {
    const view = this.views()[index];
    if (!view || index === this.active()) return;
    // The table of the view before is not shown while this one is read.
    this.result.set(null);
    this.error.set(null);
    this.active.set(index);
    this.choice.set({ view: { index, name: view.name }, sort: null });
  }

  /** A click on a column header: ascending, descending, then no sort of the click. */
  protected sortBy({ sortField, sortOrder }: HxLazyLoadEvent): void {
    const shift = this.shiftKey;
    this.shiftKey = false;
    const field = sortField ?? this.sortField();
    if (!field) return;
    this.setSort(field, sortField ? (sortOrder === -1 ? "DESC" : "ASC") : null, shift);
  }

  /** Opens a web, mail or phone address of a link outside the app. */
  protected async openExternal(url: string): Promise<void> {
    try {
      await openUrl(url);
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
      if (isEpubPath(path)) await this.tabs.openEpub(path);
      else if (isPdfPath(path)) await this.tabs.openPdf(path);
      else if (isBasePath(path)) this.tabs.openBase(path);
      else if (!isMarkdownPath(path)) await openPath(path);
      else if (this.settings.previewTabs()) await this.tabs.openPreview(path);
      else await this.tabs.openInNewTab(path);
    } catch (err) {
      // Opening switches the tab, so this component may be gone: the notice goes to the app.
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }
}

/**
 * The index of the chosen view, which an edit of the file may have moved; else the first table view,
 * as the core picks it. Null without a view.
 */
function shownView(views: BaseView[], chosen: BaseChoice["view"]): number | null {
  if (chosen) {
    if (views[chosen.index]?.name === chosen.name) return chosen.index;
    const named = views.findIndex((v) => v.name === chosen.name);
    if (chosen.name !== null && named >= 0) return named;
  }
  if (!views.length) return null;
  return Math.max(
    views.findIndex((v) => v.type === "table"),
    0,
  );
}

/** The index of the view called `name`, else of one that differs in case only; null without one. */
function namedView(views: BaseView[], name: string): number | null {
  let index = views.findIndex((v) => v.name === name);
  if (index < 0) index = views.findIndex((v) => v.name?.toLowerCase() === name.toLowerCase());
  return index < 0 ? null : index;
}

/** `formula.x` as `formula["x"]`, the other way `order` may name it. */
function formulaBracketed(value: string): string {
  return value.startsWith("formula.") ? `formula[${JSON.stringify(value.slice(8))}]` : value;
}

/** What a write of the tab changes in the base. */
type Written = "column" | "order" | "sort" | "filter" | "view";

function notWritten(reason: string, what: Written): string {
  if (what === "order")
    return $localize`:@@base.order.failed:The columns were not changed: ${reason}:reason:`;
  if (what === "view")
    return $localize`:@@base.view.failed:The view was not changed: ${reason}:reason:`;
  if (what === "filter")
    return $localize`:@@base.filter.failed:The filter was not saved: ${reason}:reason:`;
  return what === "column"
    ? $localize`:@@base.column.failed:The column was not added: ${reason}:reason:`
    : $localize`:@@base.sort.failed:The sort was not saved: ${reason}:reason:`;
}

function changedOnDisk(what: Written): string {
  if (what === "order")
    return $localize`:@@base.order.changedOnDisk:This base changed on disk, so the columns were not changed. The view shows the new version; change the columns again.`;
  if (what === "view")
    return $localize`:@@base.view.changedOnDisk:This base changed on disk, so the view was not changed. The view shows the new version; change it again.`;
  if (what === "filter")
    return $localize`:@@base.filter.changedOnDisk:This base changed on disk, so the filter was not saved. The view shows the new version; change the filter again.`;
  return what === "column"
    ? $localize`:@@base.column.changedOnDisk:This base changed on disk, so the column was not added. The view shows the new version; add the column again.`
    : $localize`:@@base.sort.changedOnDisk:This base changed on disk, so the sort was not saved. The view shows the new version; sort again.`;
}

function groupRow(label: string, group: BaseGroup, index: number): ViewRow {
  return {
    key: `group ${index}`,
    group: { label, value: cellText(group.value) || "No value", count: group.rows },
    cells: [],
    path: "",
    title: "",
    properties: [],
    cover: null,
  };
}

/** `rowNote` is the note of the row when the cell is its name. */
function viewCell(cell: BaseCell, rowNote: string | null): ViewCell {
  const link = cell.type === "link" ? (cell.value as BaseLink) : null;
  // Only notes open in a tab; a link to another file or to no file is text.
  const linked = link?.path && isMarkdownPath(link.path) ? link.path : null;
  return {
    text: cellText(cell),
    checked: cell.type === "checkbox" ? cell.value === true : null,
    note: rowNote ?? linked,
    url: link?.url ?? null,
    failed: cell.type === "error",
    edit: null,
  };
}
