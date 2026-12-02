import type { Command } from "../commands/command-registry";
import type { TabsService } from "../tabs/tabs.service";

/**
 * Highlight the selection of a book, edit its comment and remove it (#823), and write the note of
 * its highlights (#826). Available while a book tab is active; the reader of that tab
 * (`Tab.epubReader`) does the work.
 */
export function epubHighlightCommands(tabs: TabsService): Command[] {
  const bookOpen = () => tabs.activeTab().view() === "epub";
  const reader = () => tabs.activeTab().epubReader;
  return [
    {
      id: "highlight-selection",
      group: "Edit",
      title: "Highlight selection",
      shortcut: "Mod+Shift+H",
      keys: ["Mod+Shift+H"],
      when: bookOpen,
      run: () => reader()?.highlightSelection(false),
    },
    {
      id: "highlight-selection-with-comment",
      group: "Edit",
      title: "Highlight selection with comment",
      when: bookOpen,
      run: () => reader()?.highlightSelection(true),
    },
    {
      id: "edit-highlight-comment",
      group: "Edit",
      title: "Edit highlight comment",
      when: bookOpen,
      run: () => reader()?.editHighlightComment(),
    },
    {
      id: "remove-highlight",
      group: "Edit",
      title: "Remove highlight",
      when: bookOpen,
      run: () => reader()?.removeHighlight(),
    },
    {
      id: "create-note-from-highlights",
      group: "Edit",
      title: "Create note from highlights",
      when: bookOpen,
      run: () => reader()?.createNoteFromHighlights(),
    },
  ];
}
