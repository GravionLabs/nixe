import { Component, EventEmitter, Input, Output } from "@angular/core";
import { HxSplitter } from "@gravionlabs/helix-ui";

import {
  MIN_PANEL_WIDTH,
  MIN_TOC_WIDTH,
  maxPanelWidth,
  maxTocWidth,
} from "../../core/panel/panel-width";
import type { PanelSide } from "../../core/panel/panel-width";

/**
 * The resize edge of a panel: a Helix splitter with the limits of the panel, which is dragged or
 * moved with the arrow keys. With the side `right` it is the left edge of the right panel; with
 * `left` it lies between a column (table of contents of a book, links navigation) and the content,
 * and `windowWidth` is the width of the view.
 */
@Component({
  selector: "app-panel-resizer",
  imports: [HxSplitter],
  templateUrl: "./panel-resizer.component.html",
  host: {
    "[class.after]": "side === 'left'",
  },
  styles: `
    :host {
      display: flex;
      position: absolute;
      inset-block: 0;
      inset-inline-start: 0;
      z-index: 2;
    }
    /* Between two columns it takes its own room, so it covers no scrollbar. */
    :host(.after) {
      position: static;
      flex: none;
    }
  `,
})
export class PanelResizerComponent {
  // Decorators: signal inputs and outputs are not registered when the specs run under the JIT compiler.
  @Input() width = 0;
  @Input() windowWidth = 0;
  @Input() sidebarWidth = 0;
  @Input() side: PanelSide = "right";
  @Input() label = $localize`:@@panelResizer.label:Resize panel`;
  @Output() readonly widthChange = new EventEmitter<number>();

  // An overlaying panel in a very narrow window may be narrower than its usual minimum.
  protected readonly min = () =>
    this.side === "left" ? MIN_TOC_WIDTH : Math.min(MIN_PANEL_WIDTH, this.max());
  protected readonly max = () =>
    this.side === "left"
      ? maxTocWidth(this.windowWidth)
      : maxPanelWidth(this.windowWidth, this.sidebarWidth);
}
