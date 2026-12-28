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

/** The rows that show: the children of a node only when its key is in `unfolded`. */
export function visibleTags(tree: readonly TagNode[], unfolded: ReadonlySet<string>): TagNode[] {
  return tree.flatMap((node) => [
    node,
    ...(unfolded.has(node.key) ? visibleTags(node.children, unfolded) : []),
  ]);
}
