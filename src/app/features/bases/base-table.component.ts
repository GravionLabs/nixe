import { NgTemplateOutlet } from "@angular/common";
import {
  Component,
  type ElementRef,
  EventEmitter,
  Input,
  Output,
  effect,
  viewChild,
} from "@angular/core";
import type { HxColumn } from "@gravionlabs/helix-ui";
import {
  HxButton,
  HxColumnHeader,
  HxDataTable,
  HxInput,
  HxListbox,
  HxMenu,
  HxPopover,
  HxTableBody,
  HxTableFooter,
  HxTooltip,
} from "@gravionlabs/helix-ui";

import { basename } from "../../core/markdown/paths";
import { BaseCellComponent } from "./base-cell.component";
import type { BaseCellEdits } from "./base-cell-edits";
import type { BaseColumnArrange } from "./base-column-arrange";
import type { BaseColumnPicker } from "./base-column-picker";
import type { BaseNoteNaming } from "./base-note-naming";
import type { ViewRow, ViewSummary } from "./base-rows";
import type { BaseSorting } from "./base-sorting";
import { baseText } from "./base-texts";
import { BaseValueComponent } from "./base-value.component";

/** The table view of a base. */
@Component({
  selector: "app-base-table",
  imports: [
    BaseCellComponent,
    BaseValueComponent,
    HxButton,
    HxColumnHeader,
    HxDataTable,
    HxInput,
    HxListbox,
    HxMenu,
    HxPopover,
    HxTableBody,
    HxTableFooter,
    HxTooltip,
    NgTemplateOutlet,
  ],
  templateUrl: "./base-table.component.html",
  styleUrl: "./base-table.component.css",
  host: {
    // Shift on the click of a header adds a sort entry.
    "(pointerdown)": "sorting.rememberShift($event); arrange.press($event)",
    "(keydown)": "sorting.rememberShift($event)",
  },
})
export class BaseTableComponent {
  @Input({ required: true }) rows!: ViewRow[];
  /** One entry per column over all rows, shown below them; null without summaries. */
  @Input() summaries: (ViewSummary | null)[] | null = null;
  @Input({ required: true }) columns!: HxColumn[];
  /** The name of the base: the label of the table. */
  @Input({ required: true }) name!: string;
  /** The last header gets the **+**. */
  @Input({ required: true }) canAddColumn!: boolean;
  @Input({ required: true }) sorting!: BaseSorting;
  @Input({ required: true }) arrange!: BaseColumnArrange;
  @Input({ required: true }) picker!: BaseColumnPicker;
  @Input({ required: true }) cellEdits!: BaseCellEdits;
  @Input({ required: true }) noteNaming!: BaseNoteNaming;
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();

  private readonly noteInput = viewChild<ElementRef<HTMLInputElement>>("noteInput");
  protected readonly text = baseText;
  protected readonly stemOf = (path: string): string => basename(path).replace(/\.md$/iu, "");

  /**
   * The columns the heading of a group spans: up to the first one with a summary, which stands
   * in a cell of its own unless it is the first column.
   */
  protected headingSpan(summaries: (ViewSummary | null)[] | null): number {
    const first = summaries?.findIndex((summary) => summary !== null) ?? -1;
    return first < 0 ? this.columns.length : Math.max(first, 1);
  }

  constructor() {
    effect(() => {
      const input = this.noteInput()?.nativeElement;
      if (!input) return;
      input.focus();
      input.select();
    });
  }
}
