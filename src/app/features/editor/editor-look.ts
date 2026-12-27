import { Prec } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import type { BlockInfo, EditorView } from "@codemirror/view";
import { BlockType, GutterMarker, lineNumberWidgetMarker, lineNumbers } from "@codemirror/view";

import { editorTheme } from "./editor-extensions";

class BlockNumber extends GutterMarker {
  constructor(private readonly line: number) {
    super();
  }
  override eq(other: BlockNumber): boolean {
    return other.line === this.line;
  }
  override toDOM(): Node {
    return document.createTextNode(String(this.line));
  }
}

/**
 * The gutter with the line numbers of the file (#1988), left of the fold arrows. A block that the live
 * preview draws in place of its lines shows the number of its first one; a widget that stands beside a
 * line (a warning) shows none.
 */
export function lineNumberGutter(): Extension {
  return Prec.high([
    lineNumbers(),
    lineNumberWidgetMarker.of((view: EditorView, _widget, block: BlockInfo) =>
      block.type === BlockType.WidgetRange
        ? new BlockNumber(view.state.doc.lineAt(block.from).number)
        : null,
    ),
  ]);
}

/** The settings that decide how the editor looks; all can change while a note is open. */
export interface LookSettings {
  dark(): boolean;
  zoom(): number;
  lineNumbers(): boolean;
}

/** The theme and, when the setting is on, the line numbers. */
export function editorLook(settings: LookSettings): Extension {
  return [
    editorTheme(settings.dark(), settings.zoom()),
    settings.lineNumbers() ? lineNumberGutter() : [],
  ];
}
