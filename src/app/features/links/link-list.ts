import type { BaseCell, BaseCover, BaseLink, BaseResult } from "../../core/file/backend";
import { cellText } from "../bases/cell-text";
import { colorOf, type CollectionColor, type CollectionColors } from "./collection-colors";

export type LinkStatus = "unread" | "read";

/** A link note as the Links view shows it. */
export interface LinkItem {
  /** The note, relative to the vault. */
  path: string;
  /** The `title` of the note, else its file name. */
  title: string;
  site: string;
  /** The `description` of the note; empty without one. */
  description: string;
  tags: string[];
  /** The `saved` property as text; empty without one. */
  saved: string;
  status: LinkStatus;
  /** Whether the note has `pinned: true`. */
  pinned: boolean;
  /** The `http` or `https` address of the page; null without one. */
  url: string | null;
  /** The folder of the collection below the links folder; empty for a note that is in none. */
  collection: string;
  cover: BaseCover | null;
  /** The `favicon` property, when it is an address of the web. */
  favicon: string | null;
  /** The `archive` property: file names relative to the folder of the note. */
  archive: string[];
}

/** What the view shows of the links; null and an empty search stand for "all". */
export interface LinkFilter {
  collection: string | null;
  tag: string | null;
  status: LinkStatus | null;
  search: string;
}

export type LinkSortKey = "saved" | "title" | "site";

export interface LinkSort {
  by: LinkSortKey;
  ascending: boolean;
}

/** A collection in the navigation column. */
export interface CollectionRow {
  /** The folder below the links folder. */
  path: string;
  name: string;
  /** 0 for a folder right in the links folder. */
  depth: number;
  /** The links in the folder and its sub folders. */
  count: number;
  hasChildren: boolean;
  /** The stored color; null for the default color. */
  color: CollectionColor | null;
}

export interface TagRow {
  tag: string;
  count: number;
}

/** Only `read` is read: a note without a status, or with another one, stays in the inbox. */
export function statusOf(value: string): LinkStatus {
  return value.trim().toLowerCase() === "read" ? "read" : "unread";
}

/** The address, when it is one of the web: the text of a note must not start anything else. */
export function webAddress(text: string): string | null {
  const address = text.trim();
  return /^https?:\/\/\S+$/i.test(address) ? address : null;
}

/** The collection of a note: its folder below the links folder; empty outside of that one. */
export function collectionOf(path: string, linksFolder: string): string {
  const folder = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
  return folder.startsWith(`${linksFolder}/`) ? folder.slice(linksFolder.length + 1) : "";
}

export function listOf(value: unknown): string[] {
  const items = Array.isArray(value) ? value : [value];
  return items.filter((item): item is string => typeof item === "string" && item !== "");
}

export function tagsOf(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,\s]+/)
      : [];
  return items.map((item) => String(item).replace(/^#/, "")).filter(Boolean);
}

/** The links of the answer to `links-base.json`, in its order. */
export function linkItems(result: BaseResult, linksFolder: string): LinkItem[] {
  return result.rows.map((row) => {
    const cell = (id: string): BaseCell | undefined =>
      row.cells[result.columns.findIndex((c) => c.id === id)];
    const text = (id: string): string => {
      const found = cell(id);
      return found ? cellText(found) : "";
    };
    const url = cell("url");
    const address = url?.type === "link" ? ((url.value as BaseLink).url ?? "") : text("url");
    const file = row.path.slice(row.path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
    return {
      path: row.path,
      title: text("title") || file,
      site: text("site"),
      description: text("description"),
      tags: tagsOf(cell("tags")?.value),
      saved: text("saved"),
      status: statusOf(text("status")),
      pinned: cell("pinned")?.value === true,
      url: webAddress(address),
      collection: collectionOf(row.path, linksFolder),
      cover: row.cover,
      favicon: webAddress(text("favicon")),
      archive: listOf(cell("archive")?.value),
    };
  });
}

const within = (collection: string, folder: string): boolean =>
  collection === folder || collection.startsWith(`${folder}/`);

/** Every word of the search is in the title, the address, the description or a tag. */
function matches(link: LinkItem, words: readonly string[]): boolean {
  if (!words.length) return true;
  const texts = [link.title, link.url ?? "", link.description, ...link.tags].map((text) =>
    text.toLowerCase(),
  );
  return words.every((word) => texts.some((text) => text.includes(word)));
}

/** A collection holds the notes of its sub folders too; tags and the search ignore case. */
export function filterLinks(links: readonly LinkItem[], filter: LinkFilter): LinkItem[] {
  const { collection, status } = filter;
  const tag = filter.tag?.toLowerCase();
  const words = filter.search.toLowerCase().split(/\s+/).filter(Boolean);
  return links.filter(
    (link) =>
      (collection === null || within(link.collection, collection)) &&
      (tag === undefined || link.tags.some((t) => t.toLowerCase() === tag)) &&
      (status === null || link.status === status) &&
      matches(link, words),
  );
}

const byName = (a: string, b: string): number => a.localeCompare(b);

/** The time of a `saved` value; a note without a readable one counts as the oldest. */
function time(saved: string): number {
  const value = Date.parse(saved);
  return Number.isNaN(value) ? Number.MIN_SAFE_INTEGER : value;
}

/** The links in the chosen order; links that are equal keep the order they came in. */
export function sortLinks(links: readonly LinkItem[], sort: LinkSort): LinkItem[] {
  const { by } = sort;
  const compare = (a: LinkItem, b: LinkItem): number =>
    by === "saved" ? time(a.saved) - time(b.saved) : byName(a[by], b[by]);
  const direction = sort.ascending ? 1 : -1;
  return [...links].sort((a, b) => direction * compare(a, b));
}

/** Compares folder paths part by part, so that a sub folder follows its parent. */
function byFolder(a: string, b: string): number {
  const [left, right] = [a.split("/"), b.split("/")];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = byName(left[i]!, right[i]!);
    if (order) return order;
  }
  return left.length - right.length;
}

/**
 * The tree of the collections in the order it is shown: the sub folders of the links folder and
 * the folders of the links (the list of folders may be older than the one of the links).
 */
export function collectionRows(
  folders: readonly string[],
  links: readonly LinkItem[],
  colors: CollectionColors = {},
): CollectionRow[] {
  const all = new Set<string>();
  for (const folder of [...folders, ...links.map((link) => link.collection)]) {
    const parts = folder ? folder.split("/") : [];
    parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join("/")));
  }
  const sorted = [...all].sort(byFolder);
  return sorted.map((path, i) => {
    const parts = path.split("/");
    return {
      path,
      name: parts[parts.length - 1]!,
      depth: parts.length - 1,
      count: links.filter((link) => within(link.collection, path)).length,
      hasChildren: sorted[i + 1]?.startsWith(`${path}/`) ?? false,
      color: colorOf(colors, path),
    };
  });
}

/** The rows that no collapsed collection above them hides. */
export function openRows(
  rows: readonly CollectionRow[],
  collapsed: ReadonlySet<string>,
): CollectionRow[] {
  return rows.filter(({ path }) => {
    const parts = path.split("/");
    return !parts.slice(0, -1).some((_, i) => collapsed.has(parts.slice(0, i + 1).join("/")));
  });
}

/** Every tag of the links once, spelled as it is found first, with the number of links that have it. */
export function tagRows(links: readonly LinkItem[]): TagRow[] {
  const all = new Map<string, TagRow>();
  for (const link of links) {
    const own = new Map<string, string>();
    for (const tag of link.tags) if (!own.has(tag.toLowerCase())) own.set(tag.toLowerCase(), tag);
    for (const [key, tag] of own) {
      const row = all.get(key);
      if (row) row.count++;
      else all.set(key, { tag, count: 1 });
    }
  }
  return [...all.values()].sort((a, b) => byName(a.tag, b.tag));
}

/** The most cards a row of the Dashboard holds. */
export const ROW_SIZE = 10;

/** A top-level collection on the Dashboard, with its newest links. */
export interface DashboardSection {
  /** The folder below the links folder. */
  path: string;
  name: string;
  color: CollectionColor | null;
  links: LinkItem[];
}

export interface Dashboard {
  /** The newest links of the vault. */
  recent: LinkItem[];
  sections: DashboardSection[];
}

function newest(links: readonly LinkItem[]): LinkItem[] {
  return sortLinks(links, { by: "saved", ascending: false }).slice(0, ROW_SIZE);
}

/** The rows of the Dashboard; a collection holds the links of its sub folders too. */
export function dashboardOf(
  links: readonly LinkItem[],
  collections: readonly CollectionRow[],
): Dashboard {
  return {
    recent: newest(links),
    sections: collections
      .filter((row) => row.depth === 0)
      .map(({ path, name, color }) => ({
        path,
        name,
        color,
        links: newest(links.filter((link) => within(link.collection, path))),
      })),
  };
}

/** The paths of the links from `from` to `to` in the order shown, both included; just `to` when `from` is not shown. */
export function rangeOf(links: readonly LinkItem[], from: string, to: string): string[] {
  const a = links.findIndex((link) => link.path === from);
  const b = links.findIndex((link) => link.path === to);
  if (b < 0) return [];
  if (a < 0) return [to];
  return links.slice(Math.min(a, b), Math.max(a, b) + 1).map((link) => link.path);
}
