import { NgTemplateOutlet } from "@angular/common";
import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  Output,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import {
  HxButton,
  HxInput,
  HxKbd,
  HxList,
  HxListRow,
  HxMenu,
  type HxMenuItem,
} from "@gravionlabs/helix-ui";

import { basename } from "../../core/markdown/paths";
import { CollectionActionsService } from "./collection-actions.service";
import { swatch } from "../../core/links/collection-colors";
import { collectionMenu } from "./collection-menu";
import type { CollectionRow, LinkItem, TagRow } from "../../core/links/link-list";
import { pasteKeys } from "./link-paste-hint";
import type { NavigationSection } from "./links-dashboard.component";
import { LinksViewService, type LinksPage } from "../../core/links/links-view.service";
import { TagActionsService } from "./tag-actions.service";
import { tagMenu } from "./tag-menu";

/**
 * The navigation column of the Links view: the search, the pages, the collections and the tags.
 * The entries are one list: the arrow keys move through it and Enter opens an entry; Right and
 * Left expand and collapse a collection. A collection has a context menu (right click, the menu
 * key or Shift+F10) and takes a link that is dropped on it.
 */
@Component({
  selector: "app-links-navigation",
  imports: [NgTemplateOutlet, HxButton, HxInput, HxKbd, HxList, HxListRow, HxMenu],
  templateUrl: "./links-navigation.component.html",
  styleUrl: "./links-navigation.component.css",
})
export class LinksNavigationComponent {
  protected readonly view = inject(LinksViewService);
  protected readonly actions = inject(CollectionActionsService);
  protected readonly tagActions = inject(TagActionsService);
  protected readonly swatch = swatch;
  protected readonly pasteKeys = pasteKeys();
  /** The entries of the context menu of the collection or tag it was opened on. */
  protected readonly menuItems = signal<HxMenuItem[]>([]);
  /** The accessible name of the shared menu: what it acts on (a collection or a tag). */
  protected readonly menuLabel = signal(
    $localize`:@@links.nav.collectionActions:Collection actions`,
  );
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly editInput = viewChild<ElementRef<HTMLInputElement>>("editInput");

  constructor() {
    // The field of a new or renamed collection takes the focus; a rename selects the name.
    effect(() => {
      const input = this.editInput()?.nativeElement;
      if (!input) return;
      input.focus();
      input.select();
    });
  }

  // Decorators: signal inputs and outputs are not registered when the specs run under the JIT compiler.
  /** The collections that are shown: those below a collapsed one are left out. */
  @Input() collections: readonly CollectionRow[] = [];
  @Input() tags: readonly TagRow[] = [];
  /** The links: a tag is renamed and removed in these. */
  @Input() links: readonly LinkItem[] = [];
  /** The collection and the tag that filter the Links page. */
  @Input() collection: string | null = null;
  @Input() tag: string | null = null;
  @Input() pinnedCount = 0;
  /** The drop target under a dragged link: a collection, `""` for the Links page entry. */
  @Input() dropTarget: string | null = null;
  /** The drop target under a dragged collection: a collection, `""` for the heading. */
  @Input() collectionDropTarget: string | null = null;
  /** Enter in the search field: search the text of the notes. */
  @Output() readonly searchText = new EventEmitter<string>();
  /** The button "New Link". */
  @Output() readonly addLink = new EventEmitter<void>();

  protected readonly pages: readonly { id: LinksPage; label: string }[] = [
    { id: "dashboard", label: $localize`:@@links.nav.dashboard:Dashboard` },
    { id: "links", label: $localize`:@@links.nav.links:Links` },
    { id: "pinned", label: $localize`:@@links.nav.pinned:Pinned` },
  ];

  protected toggleLabel(row: { path: string; name: string }): string {
    return this.view.collapsed().has(row.path)
      ? $localize`:@@links.nav.expand:Expand ${row.name}:name:`
      : $localize`:@@links.nav.collapse:Collapse ${row.name}:name:`;
  }

  protected actionsOf(name: string): string {
    return $localize`:@@links.nav.actionsOf:Actions of ${name}:name:`;
  }

  protected actionsForTag(tag: string): string {
    return $localize`:@@links.nav.actionsForTag:Actions for tag ${tag}:tag:`;
  }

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

  /** Enter applies the typed name, Escape drops it; the other keys stay in the field. */
  protected editKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      void this.actions.commitEdit((event.target as HTMLInputElement).value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      this.actions.cancelEdit();
    }
  }

  /** Leaving the field applies a valid name; an empty, unchanged or refused one is dropped. */
  protected async editBlur(event: FocusEvent): Promise<void> {
    if (!this.actions.editing()) return;
    if (!(await this.actions.commitEdit((event.target as HTMLInputElement).value))) {
      this.actions.cancelEdit();
    }
  }

  /** The name a rename starts from. */
  protected editName(): string {
    const edit = this.actions.editing();
    return edit?.mode === "rename" ? basename(edit.collection) : "";
  }

  protected newIn(parent: string | null): boolean {
    const edit = this.actions.editing();
    return edit?.mode === "new" && edit.parent === parent;
  }

  protected renaming(path: string): boolean {
    const edit = this.actions.editing();
    return edit?.mode === "rename" && edit.collection === path;
  }

  protected toggle(row: CollectionRow): void {
    this.view.setCollapsed(row.path, !this.view.collapsed().has(row.path));
  }

  /** Opens the context menu of a collection at a point; `entry` gets the focus back. */
  openMenu(
    row: CollectionRow,
    point: { x: number; y: number },
    entry: Element,
    menu: HxMenu,
  ): void {
    this.menuItems.set(collectionMenu(row.path, this.actions));
    this.menuLabel.set($localize`:@@links.nav.collectionActions:Collection actions`);
    menu.showAt(point, entry);
  }

  protected context(row: CollectionRow, event: MouseEvent, menu: HxMenu): void {
    event.preventDefault();
    const entry = event.currentTarget as Element;
    this.openMenu(row, { x: event.clientX, y: event.clientY }, entry, menu);
  }

  /** The menu button of a collection row opens the same menu below the button. */
  protected collectionMore(row: CollectionRow, event: Event, menu: HxMenu): void {
    event.stopPropagation();
    const entry = event.currentTarget as Element;
    const box = entry.getBoundingClientRect();
    this.openMenu(row, { x: box.left, y: box.bottom }, entry, menu);
  }

  protected key(row: CollectionRow, event: KeyboardEvent, menu: HxMenu): void {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      // Also stops the `contextmenu` event the webview would send for the key.
      event.preventDefault();
      const entry = event.currentTarget as Element;
      const box = entry.getBoundingClientRect();
      this.openMenu(row, { x: box.left, y: box.bottom }, entry, menu);
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      this.actions.beginRename(row.path);
      return;
    }
    if (!row.hasChildren || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    this.view.setCollapsed(row.path, event.key === "ArrowLeft");
  }

  /** Opens the context menu of a tag at a point; `entry` gets the focus back. */
  protected openTagMenu(
    tag: string,
    point: { x: number; y: number },
    entry: Element,
    menu: HxMenu,
  ): void {
    this.menuItems.set(tagMenu(tag, this.tagActions, () => this.links));
    this.menuLabel.set($localize`:@@links.nav.tagActions:Tag actions`);
    menu.showAt(point, entry);
  }

  protected tagContext(row: TagRow, event: MouseEvent, menu: HxMenu): void {
    event.preventDefault();
    const entry = event.currentTarget as Element;
    this.openTagMenu(row.tag, { x: event.clientX, y: event.clientY }, entry, menu);
  }

  /** The menu button of a tag row opens the same menu below the button. */
  protected tagMore(row: TagRow, event: Event, menu: HxMenu): void {
    event.stopPropagation();
    const entry = event.currentTarget as Element;
    const box = entry.getBoundingClientRect();
    this.openTagMenu(row.tag, { x: box.left, y: box.bottom }, entry, menu);
  }

  protected tagKey(row: TagRow, event: KeyboardEvent, menu: HxMenu): void {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const entry = event.currentTarget as Element;
      const box = entry.getBoundingClientRect();
      this.openTagMenu(row.tag, { x: box.left, y: box.bottom }, entry, menu);
    } else if (event.key === "F2") {
      event.preventDefault();
      this.tagActions.beginRename(row.tag);
    }
  }

  /** Enter applies the typed name of a tag, Escape drops it. */
  protected tagEditKey(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      void this.tagActions.commitEdit((event.target as HTMLInputElement).value, this.links);
    } else if (event.key === "Escape") {
      event.preventDefault();
      this.tagActions.cancelEdit();
    }
  }

  protected async tagEditBlur(event: FocusEvent): Promise<void> {
    if (this.tagActions.editing() === null) return;
    const value = (event.target as HTMLInputElement).value;
    if (!(await this.tagActions.commitEdit(value, this.links))) this.tagActions.cancelEdit();
  }
}
