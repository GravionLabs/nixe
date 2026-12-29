import type { Signal } from "@angular/core";
import type { HxListbox, HxPopover } from "@gravionlabs/helix-ui";

import type { BaseColumnPicker } from "./base-column-picker";
import type { BaseWriter } from "./base-writer";

/** **Group by** of a board (#2147): the list of the properties, and the choice of one. */
export class BaseGroupPicker {
  constructor(
    private readonly columns: BaseColumnPicker,
    private readonly active: Signal<number | null>,
    private readonly writer: BaseWriter,
  ) {}

  /** The properties of the notes, most used first, the `file.` fields and the formulas. */
  get options() {
    return this.columns.all;
  }

  async open(event: Event, picker: HxPopover): Promise<void> {
    picker.toggle(event);
    await this.columns.load();
  }

  toList(event: Event, list: HxListbox): void {
    this.columns.toList(event, list);
  }

  /** Writes `property` into `groupBy` of the shown view. */
  async choose(property: unknown, picker: HxPopover, list: HxListbox): Promise<void> {
    picker.hide();
    // The list keeps no choice, so the same property can be chosen again.
    list.value.set(null);
    if (typeof property !== "string") return;
    await this.writer.apply({ kind: "setGroupBy", view: this.active() ?? 0, property });
  }
}
