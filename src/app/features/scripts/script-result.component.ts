import { Component, computed, inject, output } from "@angular/core";
import { DomSanitizer } from "@angular/platform-browser";
import { HxButton, HxMessage } from "@gravionlabs/helix-ui";

import { LinkClickService } from "../../core/links/link-click.service";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { SettingsService } from "../../core/settings/settings.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { commandErrorMessage } from "../../core/i18n/command-error";

const STATUS_LABELS = {
  ok: "Finished",
  error: "Error",
  failed: "Failed",
  timeout: "Timed out",
  cancelled: "Stopped",
  refused: "Refused",
} as const;

/** The result panel of the right panel: the text of the last run, or why nothing was applied. */
@Component({
  selector: "app-script-result",
  templateUrl: "./script-result.component.html",
  styleUrl: "./script-result.component.css",
  imports: [HxButton, HxMessage],
})
export class ScriptResultComponent {
  protected readonly scripts = inject(ScriptsService);
  private readonly markdown = inject(MarkdownService);
  private readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly links = inject(LinkClickService);

  readonly failed = output<string>();
  readonly copied = output<string>();

  protected readonly labels = STATUS_LABELS;

  private readonly sanitizer = inject(DomSanitizer);

  protected readonly html = computed(() => {
    const text = this.scripts.outcome()?.text;
    if (!text) return "";
    const html = this.markdown.render(text, {
      filePath: null,
      wikiRoot: null,
      math: this.settings.math(),
      vaultFiles: this.workspace.vaultFiles(),
      vaultRoot: this.workspace.vaultRoot(),
    });
    // Already sanitized with DOMPurify by the pipeline, as in the viewer; Angular's sanitizer
    // would drop what the note styles need (`data-target` of a wikilink).
    return this.sanitizer.bypassSecurityTrustHtml(html);
  });

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.emit("Copied the result.");
    } catch (err) {
      this.failed.emit(`Copy failed: ${commandErrorMessage(err)}`);
    }
  }

  /** A link of the answer never navigates the app (see LinkClickService). */
  protected onClick(event: Event): Promise<void> {
    return this.links.handle(event, {
      from: null,
      notify: (message) => this.failed.emit(message),
    });
  }
}
