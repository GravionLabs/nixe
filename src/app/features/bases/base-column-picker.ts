import { computed, signal } from "@angular/core";
import type { Signal } from "@angular/core";
import type { HxListbox, HxPopover } from "@gravionlabs/helix-ui";

import { backend } from "../../core/file/backend";
import type { BaseResult } from "../../core/file/backend";
import { propertyColumn } from "./base-edit";
import type { BaseWriter } from "./base-writer";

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
export interface ColumnOption {
  label: string;
  value: string;
}

/** The **+** of the table header: the list of the columns that can be added (#1015). */
export class BaseColumnPicker {
  /** The property names of the notes, most used first; loaded when the list opens. */
  private readonly vaultProperties = signal<string[]>([]);
  /** The formulas of the shown base. */
  readonly formulas = signal<string[]>([]);

  constructor(
    private readonly result: Signal<BaseResult | null>,
    private readonly active: Signal<number | null>,
    private readonly writer: BaseWriter,
  ) {}

  /** The properties of the notes, the `file.` fields and the formulas of the base, once each. */
  readonly all = computed<ColumnOption[]>(() => {
    const options: ColumnOption[] = [
      ...this.vaultProperties().map((name) => ({ label: name, value: propertyColumn(name) })),
      ...FILE_FIELDS.map((field) => ({ label: field, value: field })),
      ...this.formulas().map((name) => ({ label: `formula.${name}`, value: `formula.${name}` })),
    ];
    return options.filter((option, i) => options.findIndex((o) => o.value === option.value) === i);
  });

  /** What `order` can get: all of them without the shown columns. */
  readonly options = computed<ColumnOption[]>(() => {
    const columns = this.result()?.columns ?? [];
    const ids = new Set(columns.map((c) => c.id));
    const shown = new Set(
      columns.flatMap((c) => (c.property ? [propertyColumn(c.property.toLowerCase())] : [])),
    );
    return this.all().filter(
      (option) =>
        !shown.has(option.value.toLowerCase()) &&
        !ids.has(option.value) &&
        !ids.has(formulaBracketed(option.value)),
    );
  });

  /** The **+**: opens the list of the columns that can be added. */
  async open(event: Event, picker: HxPopover): Promise<void> {
    picker.toggle(event);
    await this.load();
  }

  /** Reads the property names of the notes. */
  async load(): Promise<void> {
    try {
      const properties = await backend.properties();
      this.vaultProperties.set(properties.map((p) => p.name));
    } catch {
      // The command log has the failure already; the fields and formulas are still offered.
      this.vaultProperties.set([]);
    }
  }

  /** ArrowDown in the filter field moves to the list, where the arrows and Enter choose. */
  toList(event: Event, list: HxListbox): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    list.focus();
  }

  /**
   * Appends `column` to the `order` of the shown view. While the YAML editor of the tab holds the
   * text, the change goes into that text and is saved with it; else the file is written only while
   * it still holds what the view was read from.
   */
  async add(column: unknown, picker: HxPopover, list: HxListbox): Promise<void> {
    picker.hide();
    // The list stays alive in the popover: it keeps no choice, so the same column can be chosen again.
    list.value.set(null);
    if (typeof column !== "string") return;
    await this.writer.apply({ kind: "addColumn", view: this.active() ?? 0, column });
  }
}

/** `formula.x` as `formula["x"]`, the other way `order` may name it. */
function formulaBracketed(value: string): string {
  return value.startsWith("formula.") ? `formula[${JSON.stringify(value.slice(8))}]` : value;
}
