import { Component, EventEmitter, Input, Output, computed, inject, signal } from "@angular/core";
import { DomSanitizer } from "@angular/platform-browser";

import { classifyHref, resolveVaultLink } from "../../core/markdown/link-resolver";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { joinPath } from "../../core/markdown/paths";
import { vaultRelative } from "../../core/terminal/note-reference";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import type { HtmlValue } from "./base-rows";

const XLINK = "http://www.w3.org/1999/xlink";
const MATHML = "http://www.w3.org/1998/Math/MathML";

/**
 * HTML of a formula (`html()`). The only place of the bases that puts HTML into the page: it takes
 * the source and shows what `MarkdownService.sanitizeHtml` leaves of it, or the source as text.
 */
@Component({
  selector: "app-base-html",
  templateUrl: "./base-html.component.html",
  styleUrl: "./base-html.component.css",
  // Enter on a link is a click too.
  host: { "(click)": "follow($event)", "(auxclick)": "follow($event)" },
})
export class BaseHtmlComponent {
  private readonly markdown = inject(MarkdownService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly workspace = inject(WorkspaceService);
  private readonly shown = signal<HtmlValue>({ source: "", path: "" });

  @Input({ required: true }) set value(value: HtmlValue) {
    this.shown.set(value);
  }
  /** A file of the vault was chosen, relative to it. */
  @Output() readonly opened = new EventEmitter<string>();
  /** An address outside the app was chosen. */
  @Output() readonly openedUrl = new EventEmitter<string>();
  /** A click on nothing that has an action of its own, as a link or the summary of details has. */
  @Output() readonly beside = new EventEmitter<void>();

  protected readonly source = computed(() => this.shown().source);
  /** The file of the row, whose links and images these are; null without a vault. */
  private readonly file = computed(() => {
    const root = this.workspace.vaultRoot();
    return root === null ? null : joinPath(root, this.shown().path);
  });
  /** Null when the sanitizer failed. A signal of its own: equal HTML is not put into the page again. */
  private readonly clean = computed(() => {
    const vaultRoot = this.workspace.vaultRoot();
    try {
      return this.markdown.sanitizeHtml(this.source(), {
        filePath: this.file(),
        wikiRoot: vaultRoot,
        vaultRoot,
        vaultFiles: this.workspace.vaultFiles(),
      });
    } catch {
      return null;
    }
  });
  protected readonly content = computed(() => {
    const html = this.clean();
    // Angular's own sanitizer would drop the styles, which the one of the notes has checked.
    return html === null ? null : this.sanitizer.bypassSecurityTrustHtml(html);
  });

  /** A click or the middle button on a link: the webview never follows it itself. */
  protected follow(event: Event): void {
    const link = linkOf(event);
    if (!link) {
      if (event.type === "click" && !(event.target as Element).closest("summary"))
        this.beside.emit();
      return;
    }
    event.preventDefault();
    // The live preview and the reading view would open the link as one of their note.
    event.stopPropagation();
    // The right button only opens the menu.
    if (event.type === "auxclick" && (event as MouseEvent).button !== 1) return;
    const target = classifyHref(link.href);
    if (target.kind === "external") this.openedUrl.emit(target.url);
    else if (target.kind === "local" && !target.fileUrl) {
      const root = this.workspace.vaultRoot();
      const files = this.workspace.vaultFiles();
      const path = vaultRelative(root, resolveVaultLink(target.path, this.file(), { root, files }));
      if (path !== null) this.opened.emit(path);
    }
  }
}

/** The link the event is on; in MathML every element with an `href` is one. */
function linkOf(event: Event): { href: string | null } | null {
  const box = event.currentTarget as Element;
  let node = event.target as Element | null;
  for (; node && node !== box; node = node.parentElement) {
    const href = node.getAttribute("href") ?? node.getAttributeNS(XLINK, "href");
    if (node.localName === "a" || (node.namespaceURI === MATHML && href !== null)) return { href };
  }
  return null;
}
