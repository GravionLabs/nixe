import { Component, ElementRef, EventEmitter, Input, Output, inject } from "@angular/core";
import { HxButton, HxInput, HxList, HxListRow } from "@gravionlabs/helix-ui";

import type { CollectionRow, TagRow } from "./link-list";
import type { NavigationSection } from "./links-dashboard.component";
import { LinksViewService, type LinksPage } from "./links-view.service";

/**
 * The navigation column of the Links view: the search, the pages, the collections and the tags.
 * The entries are one list: the arrow keys move through it and Enter opens an entry; Right and
 * Left expand and collapse a collection.
 */
@Component({
  selector: "app-links-navigation",
  imports: [HxButton, HxInput, HxList, HxListRow],
  templateUrl: "./links-navigation.component.html",
  styleUrl: "./links-navigation.component.css",
})
export class LinksNavigationComponent {
  protected readonly view = inject(LinksViewService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  // Decorators: signal inputs and outputs are not registered when the specs run under the JIT compiler.
  /** The collections that are shown: those below a collapsed one are left out. */
  @Input() collections: readonly CollectionRow[] = [];
  @Input() tags: readonly TagRow[] = [];
  /** The collection and the tag that filter the Links page. */
  @Input() collection: string | null = null;
  @Input() tag: string | null = null;
  @Input() pinnedCount = 0;
  /** Enter in the search field: search the text of the notes. */
  @Output() readonly searchText = new EventEmitter<string>();
  /** The button "New Link". */
  @Output() readonly addLink = new EventEmitter<void>();

  protected readonly pages: readonly { id: LinksPage; label: string }[] = [
    { id: "dashboard", label: "Dashboard" },
    { id: "links", label: "Links" },
    { id: "pinned", label: "Pinned" },
  ];

  /** Moves the focus to the first collection or tag, when there is one. */
  focusSection(section: NavigationSection): void {
    const selector = section === "collections" ? "button.collection" : "button.tag";
    this.host.querySelector<HTMLElement>(selector)?.focus();
  }

  /** A page is marked unless a collection or tag of it is. */
  protected isPage(page: LinksPage): boolean {
    return this.view.page() === page && this.collection === null && this.tag === null;
  }

  protected enter(event: Event): void {
    const text = (event.target as HTMLInputElement).value.trim();
    if (text) this.searchText.emit(text);
  }

  protected toggle(row: CollectionRow): void {
    this.view.setCollapsed(row.path, !this.view.collapsed().has(row.path));
  }

  protected key(row: CollectionRow, event: KeyboardEvent): void {
    if (!row.hasChildren || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    this.view.setCollapsed(row.path, event.key === "ArrowLeft");
  }
}
