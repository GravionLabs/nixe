import {
  Component,
  DestroyRef,
  ElementRef,
  ViewChild,
  afterRenderEffect,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from "@angular/core";
import {
  HxButton,
  HxInput,
  HxList,
  HxListRow,
  HxMenu,
  HxMessage,
  HxSelectButton,
  HxSkeleton,
  HxTooltip,
  type HxMenuItem,
} from "@gravionlabs/helix-ui";

import { pluralForm } from "../../core/i18n/ui-locale";
import { TAG_SORTS } from "../../core/tags/tag-tree";
import type { TagNode, TagSort } from "../../core/tags/tag-tree";
import { TagsService } from "../../core/tags/tags.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LongPress } from "../sidebar/long-press";
import { tagMenu } from "./tag-menu";
import { TagRenameDialogComponent } from "./tag-rename-dialog.component";

function sortLabel(sort: TagSort): string {
  switch (sort) {
    case "name":
      return $localize`:@@tags.sort.name:Name`;
    case "count":
      return $localize`:@@tags.sort.count:Count`;
  }
}

/**
 * Sidebar: the tags of the vault as a tree; a click searches the notes of a tag (#2105), and its menu
 * renames it (#2109).
 */
@Component({
  selector: "app-tags",
  templateUrl: "./tags.component.html",
  styleUrls: ["../../shared/panel/tree-list.css", "./tags.component.css"],
  imports: [
    HxButton,
    HxInput,
    HxList,
    HxListRow,
    HxMenu,
    HxMessage,
    HxSelectButton,
    HxSkeleton,
    HxTooltip,
    TagRenameDialogComponent,
  ],
})
export class TagsComponent {
  protected readonly tags = inject(TagsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly workspace = inject(WorkspaceService);

  protected readonly sortOptions = TAG_SORTS.map((value) => ({ value, label: sortLabel(value) }));

  // A decorator: signal queries are not registered when the specs run under the JIT compiler.
  @ViewChild("menu") private readonly menu?: HxMenu;
  /** The entries of the menu for the tag it was opened on. */
  protected readonly menuItems = signal<HxMenuItem[]>([]);
  protected readonly longPress = new LongPress<TagNode>((event, node, row) =>
    this.openMenu(node, { x: event.clientX, y: event.clientY }, row),
  );
  /** The tag whose rename dialog is open; another vault closes it. */
  protected readonly renaming = linkedSignal<string | null, TagNode | null>({
    source: () => this.workspace.vaultRoot(),
    computation: () => null,
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.longPress.cancel());
    // A renamed tag takes the focus once the index lists it and the dialog is gone.
    afterRenderEffect(() => {
      const renamed = this.tags.renamed();
      const at = this.tags.rows().findIndex((row) => row.key === renamed?.to);
      if (renamed === null || at < 0 || this.renaming() !== null) return;
      this.tags.renamed.set(null);
      // The row of the old name is gone or still has the focus; anywhere else the user moved on.
      const active = document.activeElement;
      if (!active || active === document.body || active.getAttribute("data-key") === renamed.from)
        this.focus(at);
    });
    // The list follows the vault while the view is shown.
    effect(() => {
      this.tags.key();
      untracked(() => void this.tags.refresh());
    });
  }

  /** The full tag and its numbers, for the tooltip and the accessible name. */
  protected label(node: TagNode): string {
    const total =
      pluralForm(node.total) === "one"
        ? $localize`:@@tags.row.one:${node.tag}:tag:, ${node.total}:count: note`
        : $localize`:@@tags.row.other:${node.tag}:tag:, ${node.total}:count: notes`;
    // A nested tag adds notes: the ones with the tag itself are said apart.
    return node.count === node.total
      ? total
      : $localize`:@@tags.row.own:${total}:row:, ${node.count}:count: with this tag itself`;
  }

  protected foldLabel(node: TagNode): string {
    return this.tags.open().has(node.key)
      ? $localize`:@@tags.fold.collapse:Collapse ${node.tag}:tag:`
      : $localize`:@@tags.fold.expand:Expand ${node.tag}:tag:`;
  }

  protected menuLabel(node: TagNode): string {
    return $localize`:@@tags.menu.open:Actions for tag ${node.tag}:tag:`;
  }

  protected onContextMenu(event: MouseEvent, node: TagNode): void {
    event.preventDefault();
    const row = event.currentTarget as Element;
    this.openMenu(node, { x: event.clientX, y: event.clientY }, row);
  }

  /** The menu key and the button of the row open the menu below `anchor`. */
  protected openMenuBelow(node: TagNode, anchor: Element): void {
    const box = anchor.getBoundingClientRect();
    const row = anchor.closest("li")?.querySelector("button.tag") ?? anchor;
    this.openMenu(node, { x: box.left, y: box.bottom }, row);
  }

  /** `row` gets the focus back. */
  private openMenu(node: TagNode, point: { x: number; y: number }, row: Element): void {
    this.menuItems.set(
      tagMenu(node.tag, {
        rename: () => this.renaming.set(node),
        addToSearch: () => this.tags.openSearch(node.tag, true),
      }),
    );
    this.menu?.showAt(point, row);
  }

  /** Escape empties the filter field, Down goes to the first row. */
  protected onFilterKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.tags.text()) this.tags.text.set("");
    else if (event.key === "ArrowDown") this.focus(0);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  /**
   * Right and Left unfold and fold, Up and Down move; Ctrl/Cmd+Enter adds the tag to the query, F2
   * renames it, the menu key and Shift+F10 open its menu.
   */
  protected onKey(event: KeyboardEvent, node: TagNode): void {
    const rows = this.tags.rows();
    const at = rows.indexOf(node);
    const unfolded = this.tags.open().has(node.key);
    switch (event.key) {
      case "Enter":
        // A plain Enter is the click of the button.
        if (!event.ctrlKey && !event.metaKey) return;
        this.tags.openSearch(node.tag, true);
        break;
      case "ArrowDown":
        this.focus(at + 1);
        break;
      case "ArrowUp":
        this.focus(at - 1);
        break;
      case "ArrowRight":
        if (node.children.length === 0) break;
        if (unfolded) this.focus(at + 1);
        else this.tags.toggle(node.key);
        break;
      case "ArrowLeft":
        if (node.children.length > 0 && unfolded && !this.tags.filtering())
          this.tags.toggle(node.key);
        else this.focus(rows.findIndex((row) => row.key === node.parent));
        break;
      case "F2":
        this.renaming.set(node);
        break;
      case "ContextMenu":
        this.openMenuBelow(node, event.currentTarget as Element);
        break;
      case "F10":
        if (!event.shiftKey) return;
        this.openMenuBelow(node, event.currentTarget as Element);
        break;
      default:
        return;
    }
    // For the menu key also the `contextmenu` event the webview would send.
    event.preventDefault();
  }

  private focus(at: number): void {
    this.host.nativeElement.querySelectorAll<HTMLElement>("button.tag")[at]?.focus();
  }
}
