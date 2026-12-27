import { Component, EventEmitter, Input, Output } from "@angular/core";
import { HxButton } from "@gravionlabs/helix-ui";

import type { BaseCards } from "../../core/file/backend";
import type { BaseCovers } from "./base-covers";
import type { ViewRow } from "./base-rows";
import { BaseValueComponent } from "./base-value.component";

/** The cards view of a base. */
@Component({
  selector: "app-base-cards",
  imports: [BaseValueComponent, HxButton],
  templateUrl: "./base-cards.component.html",
  styleUrl: "./base-cards.component.css",
})
export class BaseCardsComponent {
  @Input({ required: true }) cards!: BaseCards;
  @Input({ required: true }) rows!: ViewRow[];
  /** The name of the base: the label of the region. */
  @Input({ required: true }) name!: string;
  @Input({ required: true }) covers!: BaseCovers;
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();
}
