import { NgTemplateOutlet } from "@angular/common";
import { Component, EventEmitter, Input, Output, ViewChild } from "@angular/core";
import { HxButton, HxListbox, HxPopover } from "@gravionlabs/helix-ui";

import type { BaseKanban } from "../../core/file/backend";
import { BaseCardComponent } from "./base-card.component";
import type { BaseCovers } from "./base-covers";
import type { BaseGroupPicker } from "./base-group-picker";
import { kanbanColumns, type KanbanColumn } from "./base-kanban";
import type { ViewRow } from "./base-rows";

/** The board of a base: one column of cards per group. */
@Component({
  selector: "app-base-kanban",
  imports: [BaseCardComponent, HxButton, HxListbox, HxPopover, NgTemplateOutlet],
  templateUrl: "./base-kanban.component.html",
  styleUrl: "./base-kanban.component.css",
})
export class BaseKanbanComponent {
  @Input({ required: true }) kanban!: BaseKanban;
  @Input({ required: true }) set rows(rows: ViewRow[]) {
    this.shownRows = rows;
    this.update();
  }
  /** The headers of the columns of the view, in their order. */
  @Input({ required: true }) set labels(labels: string[]) {
    this.headers = labels;
    this.update();
  }
  /** Whether the view groups its rows; without it there is nothing to make columns of. */
  @Input({ required: true }) grouped!: boolean;
  /** Whether **Edit base** is offered: in the tab of a `.base` file. */
  @Input() canEdit = false;
  /** The label of the property the view groups by; null when it groups by none. */
  @Input() groupLabel: string | null = null;
  /** **Group by**: null in a note, where the view cannot be changed. */
  @Input() groupPicker: BaseGroupPicker | null = null;
  /** The name of the base: the label of the region. */
  @Input({ required: true }) name!: string;
  @Input({ required: true }) covers!: BaseCovers;
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();
  @Output() readonly editBase = new EventEmitter<void>();

  private shownRows: ViewRow[] = [];
  private headers: string[] = [];
  protected columns: KanbanColumn[] = [];
  /** The label of the only column of a view without groups. */
  protected readonly allCards = $localize`:@@base.kanban.allCards:All cards`;

  protected readonly groupText = $localize`:@@base.kanban.groupBy:Group by`;
  protected readonly filterText = $localize`:@@base.column.filter:Filter`;
  protected readonly noPropertiesText = $localize`:@@base.kanban.noProperties:No properties`;

  protected groupByText(label: string): string {
    return $localize`:@@base.kanban.groupByNamed:Group by: ${label}:property:`;
  }

  /** The template of the button does not see the references of the view. */
  @ViewChild("groupPopover") private groupPopover!: HxPopover;

  protected openGroups(event: Event): void {
    void this.groupPicker?.open(event, this.groupPopover);
  }

  private update(): void {
    this.columns = kanbanColumns(this.shownRows, this.headers);
  }
}
