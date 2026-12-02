import type { Command } from "../commands/command-registry";
import type { TabsService } from "../tabs/tabs.service";
import type { HighlightTarget } from "./highlights.service";

/**
 * Highlight the selection, edit its comment and remove it (#823), and write the note of the
 * highlights (#826). Available while a book tab is active, where its reader (`Tab.epubReader`) does
 * the work, and while a PDF tab shows its pages, where its viewer does (#829).
 */
export function epubHighlightCommands(tabs: TabsService): Command[] {
  const target = (): HighlightTarget | null => {
    const tab = tabs.activeTab();
    if (tab.view() === "epub") return tab.epubReader;
    if (tab.view() === "pdf") return tab.pdf()?.viewer()?.highlights ?? null;
    return null;
  };
  const available = () => {
    const view = tabs.activeTab().view();
    return view === "epub" || (view === "pdf" && target() !== null);
  };
  return [
    {
      id: "highlight-selection",
      group: "Edit",
      title: "Highlight selection",
      shortcut: "Mod+Shift+H",
      keys: ["Mod+Shift+H"],
      when: available,
      run: () => target()?.highlightSelection(false),
    },
    {
      id: "highlight-selection-with-comment",
      group: "Edit",
      title: "Highlight selection with comment",
      when: available,
      run: () => target()?.highlightSelection(true),
    },
    {
      id: "edit-highlight-comment",
      group: "Edit",
      title: "Edit highlight comment",
      when: available,
      run: () => target()?.editHighlightComment(),
    },
    {
      id: "remove-highlight",
      group: "Edit",
      title: "Remove highlight",
      when: available,
      run: () => target()?.removeHighlight(),
    },
    {
      id: "create-note-from-highlights",
      group: "Edit",
      title: "Create note from highlights",
      when: available,
      run: () => target()?.createNoteFromHighlights(),
    },
  ];
}
