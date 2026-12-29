import { Component, EventEmitter, Input, Output } from "@angular/core";
import { HxButton, HxCheckbox } from "@gravionlabs/helix-ui";

import { BaseHtmlComponent } from "./base-html.component";
import type { ViewCell } from "./base-rows";
import { baseText } from "./base-texts";

/** A value of a note, in a cell of the table, in a card or in a list item. */
@Component({
  selector: "app-base-value",
  imports: [BaseHtmlComponent, HxButton, HxCheckbox],
  templateUrl: "./base-value.component.html",
  styleUrl: "./base-value.component.css",
})
export class BaseValueComponent {
  @Input({ required: true }) cell!: ViewCell;
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();
  /** A click on HTML beside its links. */
  @Output() readonly beside = new EventEmitter<void>();
  protected readonly text = baseText;
}
