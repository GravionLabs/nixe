import { Component, EventEmitter, Input, Output, inject, signal } from "@angular/core";
import { HxButton, HxCheckbox } from "@gravionlabs/helix-ui";

import type { BaseCover } from "../../core/file/backend";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BaseHtmlComponent } from "./base-html.component";
import { BaseIconComponent } from "./base-icon.component";
import type { ViewCell } from "./base-rows";
import { baseText } from "./base-texts";
import { coverImage, imageName } from "./cover-image";

/** A value of a note, in a cell of the table, in a card or in a list item. */
@Component({
  selector: "app-base-value",
  imports: [BaseHtmlComponent, BaseIconComponent, HxButton, HxCheckbox],
  templateUrl: "./base-value.component.html",
  styleUrl: "./base-value.component.css",
})
export class BaseValueComponent {
  @Input({ required: true }) cell!: ViewCell;
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();
  /** A click on an icon, or on HTML beside its links. */
  @Output() readonly beside = new EventEmitter<void>();
  protected readonly text = baseText;
  protected readonly name = imageName;
  /** The cell whose image could not be loaded: it shows its text. A new result tries again. */
  protected readonly failed = signal<ViewCell | null>(null);
  private readonly workspace = inject(WorkspaceService);

  /** An image of the vault loads like one in a note. */
  protected address(image: BaseCover): string | null {
    return coverImage(image, this.workspace.vaultRoot());
  }
}
