import { Component, computed, inject, output } from "@angular/core";
import { HxButton, HxList, HxListRow } from "@gravionlabs/helix-ui";

import { OpenerService } from "../../core/dialog/opener.service";
import { EditorService } from "../../core/editor/editor.service";
import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import { DocumentService } from "../../core/file/document.service";
import type { PdfViewerHandle } from "../../core/pdf/pdf-file";
import type { OutlineNode } from "../../core/outline/outline-core";
import { openablePdfUrl } from "../../core/pdf/pdf-links";
import { OutlineService } from "../../core/outline/outline.service";

/** Right-hand panel: the headings of the open note, or the outline of the open PDF, as a tree; a click goes to the heading or destination. */
@Component({
  selector: "app-outline",
  templateUrl: "./outline.component.html",
  styleUrls: ["../../shared/panel/tree-list.css", "./outline.component.css"],
  imports: [HxList, HxListRow, HxButton],
})
export class OutlineComponent {
  protected readonly outline = inject(OutlineService);
  private readonly opener = inject(OpenerService);
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);
  private readonly bookmarks = inject(BookmarksService);

  /** A tap on an entry went to its place; the note sheet of the phone closes then. */
  readonly jumped = output<void>();

  /** The headings that show, in document order: the children of a folded heading are left out. */
  protected readonly visible = computed(() => {
    const folded = this.outline.folded();
    const flatten = (nodes: readonly OutlineNode[]): OutlineNode[] =>
      nodes.flatMap((n) => [n, ...(folded.has(n.index) ? [] : flatten(n.children))]);
    return flatten(this.outline.tree());
  });

  protected foldLabel(node: OutlineNode): string {
    return this.outline.folded().has(node.index)
      ? $localize`:@@outline.fold.expand:Expand ${node.text}:heading:`
      : $localize`:@@outline.fold.collapse:Collapse ${node.text}:heading:`;
  }

  protected bookmarkHint(): string {
    return $localize`:@@outline.heading.bookmarkHint:Right-click to bookmark the heading`;
  }

  protected bookmark(event: MouseEvent, node: OutlineNode): void {
    // An entry of a PDF is not bookmarked: the browser menu stays.
    if (this.outline.pdf()) return;
    event.preventDefault();
    const rel = this.bookmarks.relative(this.doc.path());
    if (rel !== null) this.bookmarks.bookmarkHeading(rel, node.text);
  }

  protected go(node: OutlineNode): void {
    const file = this.outline.pdf();
    if (file) {
      this.goPdf(file.viewer(), node);
      this.jumped.emit();
      return;
    }
    const handle = this.editor.editing() ? this.editor.handle : null;
    this.doc.jump({ line: node.line }, () => {
      if (handle) handle.scrollToLine(node.line);
      else this.doc.pendingLine.set(node.line);
      return true;
    });
    this.jumped.emit();
  }

  /** An entry of a PDF goes to its destination; a web URL follows the scheme rule of the links. */
  private goPdf(viewer: PdfViewerHandle | null, node: OutlineNode): void {
    const target = node.pdf;
    if (target?.dest) viewer?.goToDestination(target.dest);
    else if (target?.url) {
      const url = openablePdfUrl(target.url);
      if (url) this.opener.openUrl(url).catch(() => undefined);
    }
  }
}
