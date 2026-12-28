import { NgTemplateOutlet } from "@angular/common";
import { Component, EventEmitter, Input, Output, type TemplateRef, inject } from "@angular/core";
import { HxButton, HxKbd } from "@gravionlabs/helix-ui";

import { swatch } from "../../core/links/collection-colors";
import type { Dashboard, LinkItem } from "../../core/links/link-list";
import { pasteKeys } from "./link-paste-hint";
import { LinksViewService } from "../../core/links/links-view.service";

/** A part of the navigation column that a tile leads to. */
export type NavigationSection = "collections" | "tags";

type TileId = "links" | "collections" | "tags" | "pinned";

/**
 * The Dashboard page of the Links view: four tiles with counts, the newest links and one row for
 * every top-level collection.
 */
@Component({
  selector: "app-links-dashboard",
  imports: [HxButton, HxKbd, NgTemplateOutlet],
  templateUrl: "./links-dashboard.component.html",
  styleUrl: "./links-dashboard.component.css",
})
export class LinksDashboardComponent {
  protected readonly pasteKeys = pasteKeys();
  private readonly view = inject(LinksViewService);

  // Decorators: signal inputs and outputs are not registered when the specs run under the JIT compiler.
  @Input({ required: true }) dashboard!: Dashboard;
  @Input() linkCount = 0;
  @Input() collectionCount = 0;
  @Input() tagCount = 0;
  @Input() pinnedCount = 0;
  /** The card of a link; its context is the link (`let-link`). */
  @Input({ required: true }) card!: TemplateRef<{ $implicit: LinkItem }>;
  /** A tile of the collections or the tags: show that part of the navigation column. */
  @Output() readonly showSection = new EventEmitter<NavigationSection>();

  protected get tiles(): readonly { id: TileId; label: string; count: number }[] {
    return [
      { id: "links", label: $localize`:@@links.dashboard.tileLinks:Links`, count: this.linkCount },
      {
        id: "collections",
        label: $localize`:@@links.dashboard.tileCollections:Collections`,
        count: this.collectionCount,
      },
      { id: "tags", label: $localize`:@@links.dashboard.tileTags:Tags`, count: this.tagCount },
      {
        id: "pinned",
        label: $localize`:@@links.dashboard.tilePinned:Pinned`,
        count: this.pinnedCount,
      },
    ];
  }

  /** Collections and tags have no page of their own: the Links page shows them in its column. */
  protected openTile(id: TileId): void {
    if (id === "pinned") return this.view.open("pinned");
    this.view.viewAll(null);
    if (id !== "links") this.showSection.emit(id);
  }

  protected readonly swatch = swatch;

  protected sectionLabel(name: string): string {
    return $localize`:@@links.dashboard.collectionSection:Collection ${name}:name:`;
  }

  protected viewAllOf(name: string): string {
    return $localize`:@@links.dashboard.viewAllOf:View All links of ${name}:name:`;
  }

  protected linksOf(name: string): string {
    return $localize`:@@links.dashboard.linksOf:Links of ${name}:name:`;
  }

  protected viewAll(collection: string | null): void {
    this.view.viewAll(collection);
  }
}
