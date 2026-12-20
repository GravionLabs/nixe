import type { ElementRef } from "@angular/core";
import {
  Component,
  HostListener,
  computed,
  effect,
  inject,
  untracked,
  viewChild,
} from "@angular/core";
import { DocumentService } from "../../core/file/document.service";
import { LinkClickService } from "../../core/links/link-click.service";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { MermaidRenderer } from "../../core/markdown/mermaid-renderer";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { placePopover } from "../../core/preview/preview-core";
import { SettingsService } from "../../core/settings/settings.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";

const WIDTH = 440;
const HEIGHT = 320;

/**
 * Popover with the rendered target of a hovered link. It is scrollable and its links work, but it
 * is never focused: a mouse press on it does not move the focus away from the note.
 */
@Component({
  selector: "app-link-preview",
  templateUrl: "./link-preview.component.html",
  styleUrl: "./link-preview.component.css",
})
export class LinkPreviewComponent {
  protected readonly preview = inject(LinkPreviewService);
  private readonly doc = inject(DocumentService);
  private readonly tabs = inject(TabsService);
  private readonly links = inject(LinkClickService);
  private readonly workspace = inject(WorkspaceService);
  private readonly settings = inject(SettingsService);
  private readonly markdown = inject(MarkdownService);
  private readonly mermaid = new MermaidRenderer();
  private readonly body = viewChild<ElementRef<HTMLElement>>("body");

  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly place = computed(() => {
    const shown = this.preview.shown();
    if (!shown) return null;
    return placePopover(
      shown.anchor,
      { width: WIDTH, height: HEIGHT },
      { width: window.innerWidth, height: window.innerHeight },
    );
  });

  constructor() {
    effect(() => {
      const shown = this.preview.shown();
      const el = this.body()?.nativeElement;
      if (!shown || !el) return;
      untracked(() => {
        el.innerHTML = shown.html; // sanitized by MarkdownService
        void this.markdown
          .expandEmbeds(el, {
            filePath: shown.path,
            wikiRoot: this.doc.wikiRoot(),
            math: this.settings.math(),
            vaultFiles: this.workspace.vaultFiles(),
            vaultRoot: this.workspace.vaultRoot(),
            bases: true,
          })
          .catch(() => undefined)
          .then(() => this.mermaid.render(el, this.settings.dark()))
          .catch(() => undefined);
      });
    });
  }

  @HostListener("document:keydown.escape")
  protected onEscape(): void {
    if (this.preview.shown()) this.preview.close();
  }

  protected onClick(event: MouseEvent): Promise<void> {
    return this.links.handle(event, {
      // The link resolves from the previewed note that holds it.
      from: this.preview.shown()?.path ?? null,
      notify: (message) => this.tabs.notice.set(message),
      beforeOpen: () => this.preview.close(),
    });
  }
}
