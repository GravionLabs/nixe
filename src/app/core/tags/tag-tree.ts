import type { TagTreeRow } from "../file/backend";

/** A tag of the vault with the tags nested in it. */
export interface TagNode {
  /** The full tag, lower-cased; identifies the node, also across reloads. */
  key: string;
  /** The full tag as the index spells it, without `#`. */
  tag: string;
  /** The last part of the tag. */
  name: string;
  /** 1 for a tag without a parent. */
  level: number;
  /** The key of the parent; null on the first level. */
  parent: string | null;
  /** The notes with exactly this tag. */
  count: number;
  /** The notes with this tag or a tag below it. */
  total: number;
  children: TagNode[];
}

/**
 * The rows of `tag_tree` as a tree; siblings keep their order. The parent of a tag is the longest
 * part of it before a `/` that is a row itself: the core leaves out empty levels (`a//b`, `/a`).
 */
export function tagTree(rows: readonly TagTreeRow[]): TagNode[] {
  const nodes = new Map<string, TagNode>();
  for (const { tag, count, total } of rows) {
    const key = tag.toLowerCase();
    // `a/` has no last part: it is shown as it is written.
    const name = tag.slice(tag.lastIndexOf("/") + 1) || tag;
    nodes.set(key, { key, tag, name, level: 1, parent: null, count, total, children: [] });
  }
  const roots: TagNode[] = [];
  for (const node of nodes.values()) {
    let parent: TagNode | undefined;
    for (
      let at = node.key.lastIndexOf("/");
      at > 0 && !parent;
      at = node.key.lastIndexOf("/", at - 1)
    )
      parent = nodes.get(node.key.slice(0, at));
    if (parent) {
      node.parent = parent.key;
      parent.children.push(node);
    } else roots.push(node);
  }
  const deepen = (list: TagNode[], level: number): void => {
    for (const node of list) {
      node.level = level;
      deepen(node.children, level + 1);
    }
  };
  deepen(roots, 1);
  return roots;
}

/** The orders of the Tags view; the first is the default. */
export const TAG_SORTS = ["name", "count"] as const;
export type TagSort = (typeof TAG_SORTS)[number];

/**
 * The tree with the siblings of every level in order. By name case does not count and numbers go by
 * value, in the language of `locale`; by count the most notes (`total`) stand first, then the name.
 */
export function sortTags(tree: readonly TagNode[], sort: TagSort, locale: string): TagNode[] {
  const names = new Intl.Collator(locale, { sensitivity: "accent", numeric: true });
  const byName = (a: TagNode, b: TagNode) => names.compare(a.name, b.name);
  const compare =
    sort === "count" ? (a: TagNode, b: TagNode) => b.total - a.total || byName(a, b) : byName;
  const ordered = (list: readonly TagNode[]): TagNode[] =>
    list.map((node) => ({ ...node, children: ordered(node.children) })).sort(compare);
  return ordered(tree);
}

/** What a filter text looks for: lower-cased, without a leading `#`; empty filters nothing. */
export function tagNeedle(text: string): string {
  return text.replace(/^#/, "").toLowerCase();
}

/** The tags whose full name contains the text, and their parents; all of them without a text. */
export function filterTags(tree: readonly TagNode[], text: string): TagNode[] {
  const needle = tagNeedle(text);
  if (!needle) return [...tree];
  const matching = (list: readonly TagNode[]): TagNode[] =>
    list.flatMap((node) => {
      const children = matching(node.children);
      return children.length > 0 || node.key.includes(needle) ? [{ ...node, children }] : [];
    });
  return matching(tree);
}

/** The rows that show: the children of a node only when its key is in `unfolded`. */
export function visibleTags(tree: readonly TagNode[], unfolded: ReadonlySet<string>): TagNode[] {
  return tree.flatMap((node) => [
    node,
    ...(unfolded.has(node.key) ? visibleTags(node.children, unfolded) : []),
  ]);
}

/** The tag named `tag`, without regard to case; undefined when the tree has none. */
export function findTag(tree: readonly TagNode[], tag: string): TagNode | undefined {
  const key = tag.toLowerCase();
  for (const node of tree) {
    const found = node.key === key ? node : findTag(node.children, key);
    if (found) return found;
  }
  return undefined;
}

/**
 * The unfolded keys after the rename of `from` to `to`: the branch under its new name and the
 * parents of it, so that it shows. The old keys stay, for an undo and for notes that were skipped.
 */
export function unfoldedAfterRename(
  unfolded: ReadonlySet<string>,
  from: string,
  to: string,
): Set<string> {
  const [old, key] = [from.toLowerCase(), to.toLowerCase()];
  const next = new Set(unfolded);
  for (const open of unfolded)
    if (open === old || open.startsWith(`${old}/`)) next.add(key + open.slice(old.length));
  for (let at = key.indexOf("/"); at > 0; at = key.indexOf("/", at + 1)) next.add(key.slice(0, at));
  return next;
}
