import { Component, ElementRef, effect, inject, untracked } from "@angular/core";
import { HxButton, HxList, HxListRow, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";

import { pluralForm } from "../../core/i18n/ui-locale";
import type { TagNode } from "../../core/tags/tag-tree";
import { TagsService } from "../../core/tags/tags.service";

/** Sidebar: the tags of the vault as a tree; a click searches the notes of a tag (#2105). */
@Component({
  selector: "app-tags",
  templateUrl: "./tags.component.html",
  styleUrls: ["../../shared/panel/tree-list.css", "./tags.component.css"],
  imports: [HxButton, HxList, HxListRow, HxMessage, HxSkeleton],
})
export class TagsComponent {
  protected readonly tags = inject(TagsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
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
    return this.tags.unfolded().has(node.key)
      ? $localize`:@@tags.fold.collapse:Collapse ${node.tag}:tag:`
      : $localize`:@@tags.fold.expand:Expand ${node.tag}:tag:`;
  }

  /** Right and Left unfold and fold, Up and Down move; Ctrl/Cmd+Enter adds the tag to the query. */
  protected onKey(event: KeyboardEvent, node: TagNode): void {
    const rows = this.tags.rows();
    const at = rows.indexOf(node);
    const unfolded = this.tags.unfolded().has(node.key);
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
        if (node.children.length > 0 && unfolded) this.tags.toggle(node.key);
        else this.focus(rows.findIndex((row) => row.key === node.parent));
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  private focus(at: number): void {
    this.host.nativeElement.querySelectorAll<HTMLElement>("button.tag")[at]?.focus();
  }
}
