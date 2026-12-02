import { Component, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxInput } from "@gravionlabs/helix-ui";

import { HighlightsService } from "../../core/highlights/highlights.service";

/**
 * Asks for the comment of a highlight (#823): a new one, or the one to edit. Every reader uses it
 * through `HighlightsService.askComment`.
 */
@Component({
  selector: "app-highlight-comment-dialog",
  templateUrl: "./highlight-comment-dialog.component.html",
  styleUrl: "./highlight-comment-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxInput],
})
export class HighlightCommentDialogComponent {
  private readonly highlights = inject(HighlightsService);
  protected readonly request = this.highlights.commentRequest;
  protected readonly comment = signal(this.request()?.comment ?? "");

  protected cancel(): void {
    this.request()?.resolve(null);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    this.request()?.resolve(this.comment());
  }
}
