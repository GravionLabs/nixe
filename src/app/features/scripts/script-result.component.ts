import { Component, computed, inject, output } from "@angular/core";
import { DomSanitizer } from "@angular/platform-browser";
import { HxButton, HxMessage } from "@gravionlabs/helix-ui";
import { openUrl } from "@tauri-apps/plugin-opener";

import { classifyHref } from "../../core/markdown/link-resolver";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { joinPath } from "../../core/markdown/paths";
import { parseWikilinkTarget, resolveWikilink } from "../../core/markdown/wikilink-resolver";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { SettingsService } from "../../core/settings/settings.service";
import { TabsService } from "../../core/tabs/tabs.service";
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
  private readonly tabs = inject(TabsService);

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

  /** A link of the answer never navigates the app: web pages open outside, notes in a tab. */
  protected async onClick(event: Event): Promise<void> {
    const link = (event.target as Element).closest("a");
    if (!link) return;
    event.preventDefault();
    try {
      const wiki = link.classList.contains("wikilink") ? link.getAttribute("data-target") : null;
      if (wiki !== null) {
        const root = this.workspace.vaultRoot();
        const { note } = parseWikilinkTarget(wiki);
        const file = resolveWikilink(note, this.workspace.vaultFiles() ?? []);
        if (root && file) await this.tabs.openPreview(joinPath(root, file));
        return;
      }
      const href = classifyHref(link.getAttribute("href"));
      if (href.kind === "external") await openUrl(href.url);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
