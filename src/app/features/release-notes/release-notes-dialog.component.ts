import { Component, computed, inject } from "@angular/core";
import { DomSanitizer } from "@angular/platform-browser";
import { HxButton, HxDialog } from "@gravionlabs/helix-ui";

import { OpenerService } from "../../core/dialog/opener.service";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { ReleaseNotesService } from "../../core/updater/release-notes.service";

/** Where all releases are, also those the dialog does not list. */
export const RELEASES_URL = "https://github.com/GravionLabs/nixe/releases";

/** The notes of releases, read-only (#1990). The notes themselves are English. */
@Component({
  selector: "app-release-notes-dialog",
  templateUrl: "./release-notes-dialog.component.html",
  styles: `
    p,
    h2 {
      margin: 0 0 var(--h-space-2);
    }

    .source {
      color: var(--h-text-muted-color);
      font-size: var(--h-font-size-sm);
    }

    h2 {
      font-size: var(--h-font-size-lg);
    }

    /* The dialog sets the room around the text and its background. */
    :host div.markdown-body {
      padding: 0;
      background: transparent;
      overflow-wrap: anywhere;
    }
  `,
  imports: [HxButton, HxDialog],
  // On the document: a link of the rendered notes takes the keyboard itself.
  host: { "(document:click)": "onClick($event)" },
})
export class ReleaseNotesDialogComponent {
  protected readonly releaseNotes = inject(ReleaseNotesService);
  private readonly opener = inject(OpenerService);
  private readonly markdown = inject(MarkdownService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly actions = inject(AppActionsService);

  protected readonly title = $localize`:@@releaseNotes.title:Release notes`;
  protected readonly closeLabel = $localize`:@@releaseNotes.close:Close`;
  protected readonly allLabel = $localize`:@@releaseNotes.all:All releases on GitHub`;
  protected readonly source = $localize`:@@releaseNotes.source:These notes come from GitHub.`;
  protected readonly loading = $localize`:@@releaseNotes.loading:Loading from GitHub…`;
  protected readonly failed = $localize`:@@releaseNotes.failed:The release notes could not be read from GitHub. Without a network, read them later on the releases page.`;
  protected readonly empty = $localize`:@@releaseNotes.empty:There are no release notes to show.`;

  protected readonly releases = computed(() => {
    const view = this.releaseNotes.view();
    if (view?.status !== "loaded") return [];
    return view.notes.map(({ version, notes }) => ({
      version,
      // Sanitized with DOMPurify by the pipeline, as in the viewer.
      html: this.sanitizer.bypassSecurityTrustHtml(
        this.markdown.render(notes, { filePath: null, wikiRoot: null, math: false }),
      ),
    }));
  });

  /** A link never navigates the app: a web address opens in the system browser, others do nothing. */
  protected onClick(event: Event): void {
    const link = (event.target as Element).closest(".markdown-body a");
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (/^https?:\/\//i.test(href)) this.open(href);
  }

  protected openReleases(): void {
    this.open(RELEASES_URL);
  }

  private open(url: string): void {
    void this.actions.run(() => this.opener.openUrl(url));
  }
}
