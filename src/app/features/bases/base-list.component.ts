import { NgTemplateOutlet } from "@angular/common";
import { Component, EventEmitter, Input, Output } from "@angular/core";

import type { BaseList } from "../../core/file/backend";
import { listSections, spaced, type ListSection } from "./base-list";
import type { ViewRow } from "./base-rows";
import { BaseValueComponent } from "./base-value.component";

/** The list view of a base. Its values are read-only. */
@Component({
  selector: "app-base-list",
  imports: [BaseValueComponent, NgTemplateOutlet],
  templateUrl: "./base-list.component.html",
  styleUrl: "./base-list.component.css",
})
export class BaseListComponent {
  @Input({ required: true }) list!: BaseList;
  @Input({ required: true }) set rows(rows: ViewRow[]) {
    this.shownRows = rows;
    this.update();
  }
  /** The headers of the columns, in their order. */
  @Input({ required: true }) set labels(labels: string[]) {
    this.headers = labels;
    this.update();
  }
  /** The name of the base: the label of the region. */
  @Input({ required: true }) name!: string;
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();

  private shownRows: ViewRow[] = [];
  private headers: string[] = [];
  protected sections: ListSection[] = [];
  protected readonly spaced = spaced;

  private update(): void {
    this.sections = listSections(this.shownRows, this.headers);
  }
}
