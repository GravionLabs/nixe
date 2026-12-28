import { Injectable, effect, inject, untracked } from "@angular/core";

import type { Highlight } from "../file/backend";
import { HighlightsService } from "../highlights/highlights.service";
import { toSlashes } from "../markdown/paths";
import type { FileOpener } from "../tabs/pdf-opener";
import type { Tab } from "../tabs/tab";
import { TabsService } from "../tabs/tabs.service";
import { PdfService } from "./pdf.service";

/** Opens PDFs in tabs, at most one per path, and owns each document until its tab lets go of it. */
@Injectable({ providedIn: "root" })
export class PdfTabsService implements FileOpener {
  private readonly tabs = inject(TabsService);
  private readonly pdfs = inject(PdfService);
  private readonly highlights = inject(HighlightsService);

  /** The tabs that were given a PDF; their documents are destroyed when the tabs let go of them. */
  private readonly owners = new Set<Tab>();
  /** The PDFs being read, by path: a second open of the same path waits for the first one. */
  private readonly loads = new Map<string, Promise<Tab>>();

  constructor() {
    // A tab that closes (in any way: close, close others, a new layout, …) or shows something else
    // than its PDF destroys the document and its worker task.
    effect(() => {
      const open = new Set(this.tabs.allTabs().filter((t) => t.view() === "pdf"));
      untracked(() => this.release(open));
    });
  }

  /**
   * Opens the PDF at `path` in a tab; the tab that shows it already is focused. The document is read
   * first, so a PDF that cannot be read opens no tab and the error reaches the caller. On a mobile
   * system the file goes to the system opener instead, and there is no tab (null). `highlight` (the
   * id of a passage link, #829) opens it at that passage; an id of no highlight of this PDF says so.
   */
  async open(path: string, options?: { highlight?: string | null }): Promise<Tab | null> {
    if (!this.pdfs.tabSupported) {
      await this.pdfs.openWithSystem(path);
      return null;
    }
    path = toSlashes(path);
    const target = options?.highlight ? await this.target(path, options.highlight) : null;
    const known = this.tabs.allTabs().find((t) => t.view() === "pdf" && t.pdf()?.path === path);
    if (known) return this.aim(this.tabs.show(known), target);
    // At most one tab per path: an open while the same PDF is read shows the tab of that read.
    const pending = this.loads.get(path);
    if (pending) return this.aim(this.tabs.show(await pending), target);
    const load = this.load(path).finally(() => this.loads.delete(path));
    this.loads.set(path, load);
    return this.aim(await load, target);
  }

  /** The PDF of `tab` goes to the passage of `target` (#829): at once when it is shown, else when it mounts. */
  private aim(tab: Tab, target: Highlight | null): Tab {
    const file = tab.pdf();
    if (target && file) {
      file.target = target;
      file.viewer()?.showTarget();
    }
    return tab;
  }

  /** The highlight `id` of the PDF at `path`; null and a message when it is of another source. */
  private target(path: string, id: string): Promise<Highlight | null> {
    return this.highlights.resolveIn(id, { kind: "pdf", at: this.pdfs.locate(path) });
  }

  private async load(path: string): Promise<Tab> {
    const file = await this.pdfs.load(path);
    let tab: Tab;
    try {
      tab = this.tabs.newTab();
    } catch (error) {
      // No room for a tab (MAX_TABS): the document has no owner, so it goes now.
      file.destroy();
      throw error;
    }
    this.owners.add(tab);
    tab.pdf.set(file);
    tab.view.set("pdf");
    return tab;
  }

  /** Destroys the PDF of every tab that has one and is not among `open` (open with the view `pdf`). */
  private release(open: ReadonlySet<Tab>): void {
    for (const tab of this.owners) {
      if (open.has(tab)) continue;
      this.owners.delete(tab);
      tab.pdf()?.destroy();
      tab.pdf.set(null);
    }
  }
}
