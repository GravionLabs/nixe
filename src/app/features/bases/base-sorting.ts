import { computed, signal } from "@angular/core";
import type { Signal, WritableSignal } from "@angular/core";
import type { HxColumn, HxLazyLoadEvent, HxMenu, HxMenuItem } from "@gravionlabs/helix-ui";

import type { BaseResult } from "../../core/file/backend";
import type { BaseChoice } from "../../core/tabs/tabs.service";
import type { BaseColumnArrange } from "./base-column-arrange";
import type { SortEntry } from "./base-edit-types";
import type { BaseWriter } from "./base-writer";

/** The column headers of the table: sorting by a click or the header menu. */
export class BaseSorting {
  /** The sort the view of the file has; read with the file, not in a note. */
  readonly viewSort = signal<SortEntry[]>([]);
  private shiftKey = false;
  readonly menuLabel = $localize`:@@base.sort.menu:Sort`;
  private readonly menuField = signal<string>("");

  constructor(
    private readonly host: HTMLElement,
    private readonly columns: Signal<HxColumn[]>,
    private readonly result: Signal<BaseResult | null>,
    private readonly active: Signal<number | null>,
    private readonly choice: WritableSignal<BaseChoice>,
    /** The sort of a header is written to the file: in the tab of a `.base` file, not in a note. */
    private readonly saves: Signal<boolean>,
    private readonly arrange: BaseColumnArrange,
    private readonly writer: BaseWriter,
  ) {}

  /** Remembers Shift for the click that follows: it adds a second sort entry. */
  rememberShift(event: KeyboardEvent | PointerEvent): void {
    this.shiftKey = event.shiftKey;
  }

  /** The entries of the header menu of `menuField`. */
  readonly menuItems = computed<HxMenuItem[]>(() => {
    const field = this.menuField();
    const index = this.columns().findIndex((c) => c.field === field);
    const count = this.columns().length;
    const arrange: HxMenuItem[] = this.arrange.allowed()
      ? [
          { separator: true },
          {
            label: $localize`:@@base.column.moveLeft:Move left`,
            disabled: index < 1,
            command: () => this.arrange.move(index, index - 1),
          },
          {
            label: $localize`:@@base.column.moveRight:Move right`,
            disabled: index < 0 || index >= count - 1,
            command: () => this.arrange.move(index, index + 1),
          },
          {
            label: $localize`:@@base.column.hide:Hide column`,
            // The last column cannot be hidden.
            disabled: count < 2,
            command: () => this.arrange.hide(index),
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

  /** The right click (or the menu key) on a header opens its menu. */
  headerContextMenu(event: MouseEvent, menu: HxMenu): void {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest("thead th")) return;
    const headers = [...this.host.querySelectorAll<HTMLElement>("thead th")];
    const at = headers.findIndex((th) => th.contains(target));
    const field = this.columns()[at]?.field;
    if (!field) return;
    event.preventDefault();
    this.menuField.set(field);
    menu.showAt({ x: event.clientX, y: event.clientY }, this.host);
  }

  openMenu(event: Event, field: string, menu: HxMenu): void {
    this.menuField.set(field);
    menu.toggle(event);
  }

  /** A choice of the header menu: sort the column ascending or descending, or remove the sort. */
  private sortColumn(field: string, direction: SortEntry["direction"] | null): void {
    this.setSort(field, direction, false);
  }

  /**
   * Sorts the shown view by `field`: written to the file in a base tab (with Shift, as a second
   * entry), else a choice of the moment. `null` removes the sort of the view.
   */
  private setSort(field: string, direction: SortEntry["direction"] | null, add: boolean): void {
    const column = this.columns().findIndex((c) => c.field === field);
    const property = this.result()?.columns[column]?.id;
    if (!this.saves()) {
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
    void this.writer.apply({ kind: "setSort", view: this.active() ?? 0, sort });
  }

  /** The column the tab is sorted by after a click on its header. */
  readonly field = computed(() => {
    const sort = this.choice().sort ?? this.viewSort()[0];
    const column = this.result()?.columns.findIndex((c) => c.id === sort?.property) ?? -1;
    return column < 0 ? null : `c${column}`;
  });
  readonly order = computed(() =>
    (this.choice().sort ?? this.viewSort()[0])?.direction === "DESC" ? -1 : 1,
  );

  /** A click on a column header: ascending, descending, then no sort of the click. */
  sortBy({ sortField, sortOrder }: HxLazyLoadEvent): void {
    const shift = this.shiftKey;
    this.shiftKey = false;
    const field = sortField ?? this.field();
    if (!field) return;
    this.setSort(field, sortField ? (sortOrder === -1 ? "DESC" : "ASC") : null, shift);
  }
}
