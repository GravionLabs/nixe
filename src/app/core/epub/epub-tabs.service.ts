import { Injectable, inject } from "@angular/core";

import { backend } from "../file/backend";
import { HighlightsService } from "../highlights/highlights.service";
import { isRemoteEpubUrl, toSlashes } from "../markdown/paths";
import { MobileDrawerService } from "../shell/mobile-drawer.service";
import type { Tab } from "../tabs/tab";
import { TabsService } from "../tabs/tabs.service";
import { EpubService } from "./epub.service";

/** Opens EPUB books in reader tabs, at most one per book. */
@Injectable({ providedIn: "root" })
export class EpubTabsService {
  private readonly tabs = inject(TabsService);
  private readonly books = inject(EpubService);
  private readonly highlights = inject(HighlightsService);
  private readonly drawer = inject(MobileDrawerService);

  /**
   * Opens the EPUB book at `path` in a reader tab; the tab that reads it already is focused. The
   * book is read first, so a book that cannot be read opens no tab and the error reaches the caller.
   * With `highlight` (the id of a passage link, #825) the book opens at that passage, over the saved
   * position, also when it is open already; an id that no highlight of this book has says so and
   * opens the book as without it.
   */
  async open(path: string, options?: { highlight?: string | null }): Promise<Tab> {
    const tab = await this.show(path, options?.highlight ?? null);
    this.drawer.close();
    return tab;
  }

  private async show(path: string, highlight: string | null): Promise<Tab> {
    // A link to a book on the web: the core downloads it once and the tab shows the local file.
    if (isRemoteEpubUrl(path)) path = await backend.downloadEpub(path);
    path = toSlashes(path);
    const target = highlight ? await this.target(path, highlight) : null;
    const known = this.find(path);
    if (known) return this.aim(this.tabs.show(known), target);
    const book = await this.books.load(path);
    // The same book may have been opened while this one was read.
    const again = this.find(path);
    if (again) return this.aim(this.tabs.show(again), target);
    const tab = this.tabs.newTab();
    tab.epubTarget = target;
    tab.epub.set(book);
    tab.view.set("epub");
    return tab;
  }

  private find(path: string): Tab | undefined {
    return this.tabs.allTabs().find((t) => t.view() === "epub" && t.epub()?.path === path);
  }

  /** The open book of `tab` goes to the passage `target`: at once when it is shown, else when it mounts. */
  private aim(tab: Tab, target: string | null): Tab {
    if (target) {
      tab.epubTarget = target;
      void tab.epubReader?.showTarget();
    }
    return tab;
  }

  /** The CFI of the highlight `id` of the book at `path`; null and a message when it has none. */
  private async target(path: string, id: string): Promise<string | null> {
    const source = { kind: "epub", at: this.books.locate(path) } as const;
    return (await this.highlights.resolveIn(id, source))?.cfi ?? null;
  }
}
