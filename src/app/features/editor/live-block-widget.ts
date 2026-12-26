/** The widget of a rendered block of the live preview, and where a click on it puts the cursor. */
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { WidgetType } from "@codemirror/view";

import type { BlockKind } from "../../core/editor/live-preview-core";
import { decorateCodeBlocks, handleCopyClick } from "../../core/markdown/code-blocks";
import type { LivePreviewHooks } from "./live-preview";
import { drawnLink } from "./table-widget";

/** Elements of a rendered block with a click of their own: links, checkboxes, zoomable images, diagrams. */
const OWN_CLICK = "a, button, input, summary, img, [data-zoomable], .mermaid-diagram";

export function hasOwnClick(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWN_CLICK) !== null;
}

/**
 * A click on a link of a rendered block opens it like one in a table cell. The browser must not
 * follow the anchor itself: that would only change the URL of the app.
 */
function openClickedLink(event: MouseEvent, hooks: LivePreviewHooks): void {
  const anchor = event.target instanceof Element ? event.target.closest("a") : null;
  if (!hooks.openLink || !anchor) return;
  event.preventDefault();
  if (event.shiftKey || event.altKey) return;
  const link = drawnLink(anchor);
  if (link) hooks.openLink(link, event.metaKey || event.ctrlKey);
}

/** The text position under a point. WebKit before Safari 26 only has `caretRangeFromPoint`. */
function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as {
    caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?(x: number, y: number): globalThis.Range | null;
  };
  if (doc.caretPositionFromPoint) {
    const at = doc.caretPositionFromPoint(x, y);
    return at ? { node: at.offsetNode, offset: at.offset } : null;
  }
  const range = doc.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** The line of a code block source under the pointer; the first code line where it can't be told. */
export function clickedCodeLine(block: Element, event: MouseEvent): number {
  const code = block.querySelector("pre > code");
  const at = code && caretAt(event.clientX, event.clientY);
  if (!code || !at || !code.contains(at.node)) return 1;
  const before = document.createRange();
  before.setStart(code, 0);
  before.setEnd(at.node, at.offset);
  // Line 0 of the source is the opening fence.
  return before.toString().split("\n").length;
}

/** Lines of the block source before the clicked row: a table row is its own line, the rest starts at the top. */
export function clickedLine(target: Element): number {
  const row = target.closest("tr");
  if (!row) return 0;
  const rows = [...(row.closest("table")?.rows ?? [])];
  const i = rows.indexOf(row);
  // The delimiter row `| - | - |` sits between the header and the first body row and is not rendered.
  return i <= 0 ? 0 : i + 1;
}

/** A line of a rendered code block, and what its padding adds, at the default text size. */
const CODE_LINE_PX = 18;
const CODE_PADDING_PX = 44;

export class BlockWidget extends WidgetType {
  constructor(
    private readonly source: string,
    private readonly kind: BlockKind,
    private readonly hooks: LivePreviewHooks,
  ) {
    super();
  }

  override eq(other: BlockWidget): boolean {
    return other.source === this.source && other.kind === this.kind;
  }

  override toDOM(): HTMLElement {
    const el = document.createElement("div");
    // `cm-live-code` is the class of a source line of a fence.
    el.className = `cm-live-block cm-live-${this.kind === "code" ? "code-block" : this.kind}`;
    this.hooks.render(el, this.source, this.kind);
    if (this.kind === "code") decorateCodeBlocks(el);
    el.addEventListener("click", (e) => {
      openClickedLink(e, this.hooks);
      if (e.target instanceof Element) void handleCopyClick(e.target);
    });
    return el;
  }

  /** Near the height of the drawn block, so scrolling to a long one does not jump. */
  override get estimatedHeight(): number {
    if (this.kind !== "code") return -1;
    const codeLines = Math.max(1, this.source.split("\n").length - 2);
    return codeLines * CODE_LINE_PX + CODE_PADDING_PX;
  }

  /** Pointer events reach the editor, so a click puts the cursor into the block; own clicks stay with the element. */
  override ignoreEvent(event: Event): boolean {
    return hasOwnClick(event.target);
  }
}

/** A click puts the cursor at `pos`; with Alt it adds one to those there are. */
export function clickCursor(view: EditorView, pos: number, event: MouseEvent): void {
  const cursor = EditorSelection.cursor(pos);
  view.dispatch({
    selection: event.altKey
      ? view.state.selection.addRange(cursor)
      : EditorSelection.create([cursor]),
    scrollIntoView: true,
  });
}

/**
 * A vertical cursor move jumps over a block widget. When it would pass one of the `blocks` (line
 * numbers, 1-based), the cursor goes into its first or last line instead; false leaves the key alone.
 */
export function enterSkippedBlock(
  view: EditorView,
  forward: boolean,
  blocks: readonly { first: number; last: number }[],
): boolean {
  const { doc, selection } = view.state;
  const { main } = selection;
  // With several cursors the arrow keys move them all.
  if (!main.empty || selection.ranges.length > 1) return false;
  const here = doc.lineAt(main.head);
  const there = doc.lineAt(view.moveVertically(main, forward).head).number;
  const passed = blocks.filter((b) =>
    forward ? b.first > here.number && b.first <= there : b.last < here.number && b.last >= there,
  );
  const block = forward ? passed[0] : passed.at(-1);
  if (!block) return false;
  const line = doc.line(forward ? block.first : block.last);
  view.dispatch({
    selection: { anchor: Math.min(line.from + main.head - here.from, line.to) },
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}
