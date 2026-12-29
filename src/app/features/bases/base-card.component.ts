import { Component, EventEmitter, Input, Output } from "@angular/core";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";

import type { BaseCards } from "../../core/file/backend";
import type { BaseCovers } from "./base-covers";
import type { ViewRow } from "./base-rows";
import { BaseValueComponent } from "./base-value.component";

/** The cover settings a card is drawn with. */
export type CardCover = Pick<BaseCards, "image" | "imageFit" | "imageAspectRatio">;

/** The card of one file, in the cards view and on the board. */
@Component({
  selector: "app-base-card",
  imports: [BaseValueComponent, HxButton, HxTooltip],
  templateUrl: "./base-card.component.html",
  styleUrl: "./base-card.component.css",
})
export class BaseCardComponent {
  @Input({ required: true }) row!: ViewRow;
  @Input({ required: true }) settings!: CardCover;
  @Input({ required: true }) covers!: BaseCovers;
  /** The name of the menu of the card; null for a card without one. */
  @Input() menuLabel: string | null = null;
  /** The **…** button was pressed. */
  @Output() readonly menu = new EventEmitter<Event>();
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();
}
