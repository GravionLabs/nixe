import { Component, EventEmitter, Input, Output } from "@angular/core";
import { HxButton } from "@gravionlabs/helix-ui";

import type { BaseKanban } from "../../core/file/backend";
import { BaseCardComponent } from "./base-card.component";
import type { BaseCovers } from "./base-covers";
import { kanbanColumns, type KanbanColumn } from "./base-kanban";
import type { ViewRow } from "./base-rows";

/** The board of a base: one column of cards per group. */
@Component({
  selector: "app-base-kanban",
  imports: [BaseCardComponent, HxButton],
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

  private update(): void {
    this.columns = kanbanColumns(this.shownRows, this.headers);
  }
}
