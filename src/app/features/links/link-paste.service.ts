import { Injectable, inject } from "@angular/core";

import { isUrl } from "../../core/capture/capture-core";
import { backend } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { NewLinkService } from "../../core/links/new-link.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LinksViewService } from "./links-view.service";

/**
 * Saves a pasted URL as a link note in the chosen collection. It is the save of the dialog "New
 * link" without its fields: no tags, no description; the core fetches and archives the page as for
 * `nixe clip` (`backend.clipLink`).
 */
@Injectable({ providedIn: "root" })
export class LinkPasteService {
  private readonly newLink = inject(NewLinkService);
  private readonly tabs = inject(TabsService);
  private readonly view = inject(LinksViewService);
  private readonly workspace = inject(WorkspaceService);

  /**
   * Saves `text` when it is one `http` or `https` URL; any other text does nothing. Resolves to
   * whether a link was started. A failure is shown as a notice.
   */
  async paste(text: string, collection: string | null): Promise<boolean> {
    const root = this.workspace.vaultRoot();
    const url = text.trim();
    if (root === null || !isUrl(url)) return false;
    const links = this.newLink.linksFolder();
    const folder = collection ? `${links}/${collection}` : links;
    try {
      const saved = await backend.clipLink(root, { url, tags: [], folder, description: null });
      // Another vault is open meanwhile: its tabs and view are not the place for this note.
      if (this.workspace.vaultRoot() !== root) return true;
      if (!saved.created) {
        this.tabs.notice.set(`Already saved: ${saved.path.slice(saved.path.lastIndexOf("/") + 1)}`);
        await this.tabs.openPinned(saved.path);
        return true;
      }
      if (this.view.status() === "read") this.view.status.set("unread");
      this.view.search.set("");
      await this.workspace.reloadTree().catch(() => undefined);
      if (saved.fetchError) {
        this.tabs.notice.set(`Link saved, but its page was not fetched: ${saved.fetchError}`);
      } else if (saved.archiving) {
        this.tabs.notice.set(
          saved.warning ? `Saved, archiving… ${saved.warning}` : "Saved, archiving…",
        );
      } else {
        this.tabs.notice.set(saved.warning ? `Link saved. ${saved.warning}` : "Link saved.");
      }
    } catch (err) {
      this.tabs.notice.set(
        `The link was not saved: ${commandErrorMessage(err)}`.replace(/: Error: /, ": "),
      );
    }
    return true;
  }
}
