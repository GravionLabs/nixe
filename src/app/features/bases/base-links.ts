import type { WritableSignal } from "@angular/core";

import type { OpenerService } from "../../core/dialog/opener.service";
import { backend } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import type { ReaderTabsService } from "../../core/links/reader-tabs.service";
import { isBasePath, isMarkdownPath, isReaderPath, joinPath } from "../../core/markdown/paths";
import type { SettingsService } from "../../core/settings/settings.service";
import type { TabsService } from "../../core/tabs/tabs.service";

/** Opens what a row, a card or a link of a base names. */
export class BaseLinks {
  constructor(
    private readonly vaultRoot: () => string | null,
    private readonly tabs: TabsService,
    private readonly readers: ReaderTabsService,
    private readonly settings: SettingsService,
    private readonly opener: OpenerService,
    private readonly notice: WritableSignal<string | null>,
  ) {}

  /** Opens a web, mail or phone address of a link outside the app. */
  async openExternal(url: string): Promise<void> {
    try {
      await this.opener.openUrl(url);
    } catch (err) {
      this.notice.set(commandErrorMessage(err));
    }
  }

  /**
   * Opens the file of a row or the note of a link beside the table, which stays, as the file tree
   * does: a book in the reader, a PDF in the PDF tab, a base in its tab, a note as a preview. Any
   * other file opens in the app of the system, like a link to it in a note.
   */
  async open(rel: string): Promise<void> {
    const root = this.vaultRoot();
    if (!root) return;
    const path = joinPath(root, rel);
    try {
      if (isReaderPath(path)) await this.readers.open(path);
      else if (isBasePath(path)) this.tabs.openBase(path);
      else if (!isMarkdownPath(path)) await backend.openFile(path);
      else if (this.settings.previewTabs()) await this.tabs.openPreview(path);
      else await this.tabs.openInNewTab(path);
    } catch (err) {
      // Opening switches the tab, so the component may be gone: the notice goes to the app.
      this.notice.set(commandErrorMessage(err));
    }
  }
}
