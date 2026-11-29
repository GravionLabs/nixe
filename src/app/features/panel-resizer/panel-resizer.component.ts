import { Component, EventEmitter, Input, Output } from "@angular/core";

import {
  GRAB_WIDTH,
  MIN_PANEL_WIDTH,
  MIN_TOC_WIDTH,
  clampPanelWidth,
  clampTocWidth,
  maxPanelWidth,
  maxTocWidth,
  tocWidthAfterKey,
  widthAfterKey,
} from "../../core/panel/panel-width";
import type { PanelSide } from "../../core/panel/panel-width";

/**
 * The resize edge of a panel: drag it or use the arrow keys to change the width. With the side
 * `right` it is the left edge of the right panel; with `left` it lies between the table of
 * contents of a book and the book, and `windowWidth` is the width of the reader.
 */
@Component({
  selector: "app-panel-resizer",
  templateUrl: "./panel-resizer.component.html",
  host: {
    role: "separator",
    "aria-orientation": "vertical",
    "[attr.aria-label]": "label",
    tabindex: "0",
    "[attr.aria-valuenow]": "width",
    "[attr.aria-valuemin]": "min()",
    "[attr.aria-valuemax]": "max()",
    "[style.width.px]": "grab",
    "[class.after]": "side === 'left'",
    "(pointerdown)": "start($event)",
    "(pointermove)": "move($event)",
    "(pointerup)": "end($event)",
    "(pointercancel)": "end($event)",
    "(keydown)": "key($event)",
  },
  styles: `
    :host {
      position: absolute;
      inset-block: 0;
      inset-inline-start: 0;
      z-index: 2;
      cursor: col-resize;
      touch-action: none;
    }
    /* Between two columns it takes its own room, so it covers no scrollbar. */
    :host(.after) {
      position: static;
      flex: none;
      box-sizing: border-box;
      border-inline-start: 1px solid var(--h-content-border-color);
    }
    :host(:hover),
    :host(:focus-visible),
    :host(.dragging) {
      background: var(--h-primary-color);
    }
  `,
})
export class PanelResizerComponent {
  // Decorators: signal inputs and outputs are not registered when the specs run under the JIT compiler.
  @Input() width = 0;
  @Input() windowWidth = 0;
  @Input() sidebarWidth = 0;
  @Input() side: PanelSide = "right";
  @Input() label = "Resize panel";
  @Output() readonly widthChange = new EventEmitter<number>();

  protected readonly grab = GRAB_WIDTH;
  protected readonly min = () => (this.side === "left" ? MIN_TOC_WIDTH : MIN_PANEL_WIDTH);
  protected readonly max = () =>
    this.side === "left"
      ? maxTocWidth(this.windowWidth)
      : maxPanelWidth(this.windowWidth, this.sidebarWidth);

  private drag: { x: number; width: number } | null = null;

  protected start(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.drag = { x: event.clientX, width: this.width };
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    (event.target as HTMLElement).classList.add("dragging");
    event.preventDefault();
  }

  protected move(event: PointerEvent): void {
    if (!this.drag) return;
    // A panel right of the edge grows when it is dragged left, one left of it when dragged right.
    const delta = event.clientX - this.drag.x;
    this.widthChange.emit(
      this.side === "left"
        ? clampTocWidth(this.drag.width + delta, this.windowWidth)
        : clampPanelWidth(this.drag.width - delta, this.windowWidth, this.sidebarWidth),
    );
  }

  protected end(event: PointerEvent): void {
    this.drag = null;
    (event.target as HTMLElement).classList.remove("dragging");
  }

  protected key(event: KeyboardEvent): void {
    const next =
      this.side === "left"
        ? tocWidthAfterKey(event.key, event.shiftKey, this.width, this.windowWidth)
        : widthAfterKey(event.key, event.shiftKey, this.width, this.windowWidth, this.sidebarWidth);
    if (next === null) return;
    event.preventDefault();
    this.widthChange.emit(next);
  }
}
