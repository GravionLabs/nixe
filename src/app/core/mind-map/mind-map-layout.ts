import type { MindMapNode } from "../file/backend";

export const NODE_WIDTH = 200;
export const NODE_HEIGHT = 32;
/** Between two columns; holds the lines and the fold mark. */
export const COLUMN_GAP = 48;
export const ROW_GAP = 8;

/** A visible node of the laid out tree, `x` and `y` at its top left corner. */
export interface PlacedNode {
  /** Stays the same when the tree is read again, so folds and the focus survive. */
  readonly key: string;
  readonly node: MindMapNode;
  readonly x: number;
  readonly y: number;
  /** 1 for the topic. */
  readonly level: number;
  /** Position of the parent in `nodes`; null for the topic. */
  readonly parent: number | null;
  /** 1-based position among its siblings, and how many they are. */
  readonly position: number;
  readonly siblings: number;
  readonly hasChildren: boolean;
  readonly folded: boolean;
}

export interface MindMapLayout {
  /** In reading order: every node before its children. */
  readonly nodes: readonly PlacedNode[];
  readonly width: number;
  readonly height: number;
}

/**
 * A tidy tree from left to right: one column per level, the leaves in rows of their own and a
 * parent halfway between its first and last child. The children of a `folded` key are left out.
 */
export function layoutMindMap(root: MindMapNode, folded: ReadonlySet<string>): MindMapLayout {
  const nodes: PlacedNode[] = [];
  let nextRow = 0;
  let width = 0;

  const place = (
    node: MindMapNode,
    key: string,
    level: number,
    parent: number | null,
    position: number,
    siblings: number,
  ): number => {
    const at = nodes.length;
    const x = (level - 1) * (NODE_WIDTH + COLUMN_GAP);
    const hasChildren = node.children.length > 0;
    const closed = hasChildren && folded.has(key);
    const placed = { key, node, x, y: 0, level, parent, position, siblings, hasChildren };
    nodes.push({ ...placed, folded: closed });
    width = Math.max(width, x + NODE_WIDTH);
    let y: number;
    if (!hasChildren || closed) {
      y = nextRow;
      nextRow += NODE_HEIGHT + ROW_GAP;
    } else {
      // Two headings of a note may read the same: their number among equals tells them apart.
      const seen = new Map<string, number>();
      const rows = node.children.map((child, i) => {
        const name = JSON.stringify([child.kind, child.rootPath, child.path, child.heading]);
        const nth = seen.get(name) ?? 0;
        seen.set(name, nth + 1);
        return place(child, `${key}/${name}${nth}`, level + 1, at, i + 1, node.children.length);
      });
      y = (rows[0]! + rows.at(-1)!) / 2;
    }
    nodes[at] = { ...nodes[at]!, y };
    return y;
  };

  place(root, "", 1, null, 1, 1);
  return { nodes, width, height: nextRow - ROW_GAP };
}
