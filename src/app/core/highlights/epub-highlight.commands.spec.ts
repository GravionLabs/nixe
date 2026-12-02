import { signal } from "@angular/core";
import { describe, expect, it, vi } from "vitest";

import type { EpubReaderHandle } from "../epub/epub";
import type { TabView } from "../tabs/layout";
import type { Tab, TabsService } from "../tabs/tabs.service";
import { epubHighlightCommands } from "./epub-highlight.commands";

function setup(view: TabView | null) {
  const reader: EpubReaderHandle = {
    highlightSelection: vi.fn(async () => undefined),
    editHighlightComment: vi.fn(async () => undefined),
    removeHighlight: vi.fn(async () => undefined),
    createNoteFromHighlights: vi.fn(async () => undefined),
  };
  const tab = { view: signal(view), epubReader: reader } as unknown as Tab;
  const commands = epubHighlightCommands({ activeTab: () => tab } as unknown as TabsService);
  const get = (id: string) => commands.find((c) => c.id === id)!;
  return { reader, commands, get };
}

describe("EPUB highlight commands", () => {
  it("are the commands of #823 and #826; only Highlight selection has a shortcut", () => {
    expect(setup("epub").commands.map((c) => [c.id, c.title, c.shortcut, c.keys, c.group])).toEqual(
      [
        ["highlight-selection", "Highlight selection", "Mod+Shift+H", ["Mod+Shift+H"], "Edit"],
        [
          "highlight-selection-with-comment",
          "Highlight selection with comment",
          undefined,
          undefined,
          "Edit",
        ],
        ["edit-highlight-comment", "Edit highlight comment", undefined, undefined, "Edit"],
        ["remove-highlight", "Remove highlight", undefined, undefined, "Edit"],
        [
          "create-note-from-highlights",
          "Create note from highlights",
          undefined,
          undefined,
          "Edit",
        ],
      ],
    );
  });

  it("are available only while a book tab is active", () => {
    for (const view of ["epub", "pdf", null] as const) {
      const available = setup(view).commands.map((c) => c.when!());
      expect(available).toEqual(Array<boolean>(5).fill(view === "epub"));
    }
  });

  it("run on the reader of the active tab", () => {
    const { reader, get } = setup("epub");
    get("highlight-selection").run();
    expect(reader.highlightSelection).toHaveBeenLastCalledWith(false);
    get("highlight-selection-with-comment").run();
    expect(reader.highlightSelection).toHaveBeenLastCalledWith(true);
    get("edit-highlight-comment").run();
    expect(reader.editHighlightComment).toHaveBeenCalled();
    get("remove-highlight").run();
    expect(reader.removeHighlight).toHaveBeenCalled();
    get("create-note-from-highlights").run();
    expect(reader.createNoteFromHighlights).toHaveBeenCalled();
  });
});
