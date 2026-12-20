const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, pre, td, th, blockquote, div, dt, dd, summary";
const blockIds = new WeakMap<Element, number>();
let nextBlockId = 0;

/** A number that is the same for all text nodes of the nearest block element. */
export function blockId(node: Node, root: HTMLElement): number {
  const block = node.parentElement?.closest(BLOCKS) ?? root;
  let id = blockIds.get(block);
  if (id === undefined) blockIds.set(block, (id = nextBlockId++));
  return id;
}
