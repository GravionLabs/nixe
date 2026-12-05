// A link note read from its text, and the changes the Links view writes into it.
import { splitFrontmatter } from "../../core/markdown/frontmatter";
import { changeProperty, removeProperty } from "../../core/markdown/property-change";
import { collectionOf, listOf, statusOf, tagsOf, webAddress, type LinkItem } from "./link-list";

/** A link note as its own text says it. */
export interface LinkNote {
  link: LinkItem;
  /** The `url` as written; `link.url` only holds an address of the web. */
  address: string;
}

/** The note at the vault-relative `path`; null when its text is not the one of a link note. */
export function readLinkNote(path: string, text: string, linksFolder: string): LinkNote | null {
  const { data, error } = splitFrontmatter(text);
  if (error) return null;
  // As in a base: a key that differs in case only names the same property.
  const keys = Object.keys(data);
  const value = (name: string): unknown =>
    data[keys.includes(name) ? name : (keys.find((k) => k.toLowerCase() === name) ?? name)];
  if (value("type") !== "link") return null;
  const textOf = (name: string): string => {
    const found = value(name);
    return typeof found === "string" || typeof found === "number" ? String(found) : "";
  };
  const file = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
  const address = textOf("url");
  return {
    address,
    link: {
      path,
      title: textOf("title") || file,
      site: textOf("site"),
      description: textOf("description"),
      tags: tagsOf(value("tags")),
      saved: textOf("saved"),
      status: statusOf(textOf("status")),
      pinned: value("pinned") === true,
      url: webAddress(address),
      collection: collectionOf(path, linksFolder),
      cover: null,
      favicon: webAddress(textOf("favicon")),
      archive: listOf(value("archive")),
    },
  };
}

/** The properties an edit changes; one that is absent stays as it is. */
export interface LinkChanges {
  title?: string;
  url?: string;
  /** Empty removes the property: an optional key is left out. */
  description?: string;
  tags?: string[];
}

export function applyLinkChanges(text: string, changes: LinkChanges): string {
  return Object.entries(changes).reduce(
    (next, [key, value]) =>
      value === "" ? removeProperty(next, key) : changeProperty(next, key, () => value).text,
    text,
  );
}

/** Pin writes `pinned: true`; unpin removes the key. */
export function setPinnedText(text: string, pinned: boolean): string {
  return pinned ? changeProperty(text, "pinned", () => true).text : removeProperty(text, "pinned");
}

/** Adds `tag` to the tags of the note unless it has it (any case); the others stay. */
export function addTagText(text: string, tag: string): string {
  const note = readLinkNote("", text, "");
  const tags = note?.link.tags ?? tagsOf(splitFrontmatter(text).data["tags"]);
  if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return text;
  return applyLinkChanges(text, { tags: [...tags, tag] });
}
