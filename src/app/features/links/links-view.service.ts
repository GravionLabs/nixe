import { Injectable, inject, signal } from "@angular/core";

import { SettingsService } from "../../core/settings/settings.service";
import type { LinkSortKey } from "./link-list";

/** The entries at the top of the navigation column; each is a page of the view. */
export type LinksPage = "dashboard" | "links" | "pinned";
export type LinksStatusFilter = "unread" | "read" | "all";
export type LinksLayout = "cards" | "table";

/** What was chosen in the Links view. It outlives the component, which goes when its tab hides. */
@Injectable({ providedIn: "root" })
export class LinksViewService {
  readonly page = signal<LinksPage>("dashboard");
  /** The collection or the tag the Links page is filtered by; at most one of them. */
  readonly collection = signal<string | null>(null);
  readonly tag = signal<string | null>(null);
  readonly search = signal("");
  /** Stored with the settings, so it survives a restart. */
  readonly status = inject(SettingsService).linksStatus;
  readonly sortBy = signal<LinkSortKey>("saved");
  readonly ascending = signal(false);
  readonly layout = signal<LinksLayout>("cards");
  /** The collections whose sub collections are hidden. */
  readonly collapsed = signal<ReadonlySet<string>>(new Set());

  /** The favicons that could not be loaded; each address is asked for once while the app runs. */
  readonly missingFavicons = signal<ReadonlySet<string>>(new Set());

  faviconMissing(address: string): void {
    this.missingFavicons.update((all) => new Set(all).add(address));
  }

  /** Shows a page without a collection or tag filter. */
  open(page: LinksPage): void {
    this.show(page, null, null);
  }

  openCollection(collection: string): void {
    this.show("links", collection, null);
  }

  /** Shows every link, of a collection or of all, the newest first: nothing else hides one. */
  viewAll(collection: string | null): void {
    this.status.set("all");
    this.search.set("");
    this.sortBy.set("saved");
    this.ascending.set(false);
    this.show("links", collection, null);
  }

  openTag(tag: string): void {
    this.show("links", null, tag);
  }

  /** A search shows its matches on the Links page. */
  find(text: string): void {
    this.search.set(text);
    if (text.trim()) this.page.set("links");
  }

  setCollapsed(collection: string, collapsed: boolean): void {
    this.collapsed.update((all) => {
      const next = new Set(all);
      if (collapsed) next.add(collection);
      else next.delete(collection);
      return next;
    });
  }

  /**
   * Follows a collection that was renamed, or whose content moved into `to` (`""`: the links
   * folder, which is no collection): the filter and the collapsed collections move with it.
   */
  relocate(from: string, to: string): void {
    const moved = (collection: string): string | null => {
      if (collection !== from && !collection.startsWith(`${from}/`)) return collection;
      const rest = collection.slice(from.length + 1);
      return [to, rest].filter(Boolean).join("/") || null;
    };
    const chosen = this.collection();
    if (chosen !== null) this.collection.set(moved(chosen));
    this.collapsed.update(
      (all) => new Set([...all].map(moved).filter((path): path is string => path !== null)),
    );
  }

  private show(page: LinksPage, collection: string | null, tag: string | null): void {
    this.page.set(page);
    this.collection.set(collection);
    this.tag.set(tag);
  }
}
