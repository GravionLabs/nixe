import { inject } from "@angular/core";
import { PaletteService } from "./palette.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { DocumentService } from "../file/document.service";
import { TabsService } from "../tabs/tabs.service";
import { EditorService } from "../editor/editor.service";
import { BookmarksService } from "../bookmarks/bookmarks.service";
import { ShellService } from "../shell/shell.service";
import { ComposerService } from "../composer/composer.service";
import { AppActionsService } from "../shell/app-actions.service";
import type { Command } from "./command-registry";

/** The commands about the open note: bookmarks, extraction, folding, find and history. */
export function noteCommands(): Command[] {
  const palette = inject(PaletteService);
  const workspace = inject(WorkspaceService);
  const doc = inject(DocumentService);
  const tabs = inject(TabsService);
  const editor = inject(EditorService);
  const bookmarks = inject(BookmarksService);
  const shell = inject(ShellService);
  const composer = inject(ComposerService);
  const actions = inject(AppActionsService);
  const run = (action: () => Promise<unknown>) => actions.run(action);
  const showToast = (message: string) => actions.showToast(message);
  const inVault = () => workspace.vaultRoot() !== null;
  const noteOpen = () => doc.path() !== null;
  const pdfOpen = () => {
    const tab = tabs.activeTab();
    return tab.view() === "pdf" && tab.pdf()?.viewer() != null;
  };
  /** Folds in the editor while it is open, else the headings of the reading view. */
  function foldNote(action: "fold" | "unfold" | "fold-all" | "unfold-all"): void {
    const tab = tabs.activeTab();
    if (tab.editor.editing()) tab.editor.handle?.fold?.(action);
    else tab.viewer?.fold(action);
  }

  return [
    {
      id: "quick-switcher",
      group: "Navigate",
      title: "Quick switcher",
      shortcut: "Mod+O",
      keys: ["Mod+O"],
      when: inVault,
      run: () => palette.open(),
    },
    {
      id: "bookmark-note",
      group: "Navigate",
      title: "Bookmark the note (or remove it)",
      when: noteOpen,
      run: () => bookmarks.toggleNote(),
    },
    {
      id: "bookmark-heading",
      group: "Navigate",
      title: "Bookmark the heading at the top (or remove it)",
      when: noteOpen,
      run: () => void (bookmarks.bookmarkCurrentHeading() || showToast("The note has no heading.")),
    },
    {
      id: "bookmark-search",
      group: "Navigate",
      title: "Bookmark the search (or remove it)",
      when: inVault,
      run: () => void (bookmarks.bookmarkSearch() || showToast("The search is empty.")),
    },
    {
      id: "show-bookmarks",
      group: "Navigate",
      title: "Show bookmarks",
      when: inVault,
      run: () => shell.show("bookmarks"),
    },
    {
      id: "show-bases",
      group: "Navigate",
      title: "Show bases",
      when: inVault,
      run: () => shell.show("bases"),
    },
    {
      id: "show-links",
      group: "Navigate",
      title: "Show links",
      when: inVault,
      run: () => run(async () => void tabs.openView("links")),
    },
    {
      id: "extract-selection",
      group: "Edit",
      title: "Extract selection to a note",
      when: () => noteOpen() && editor.editing(),
      run: () => run(() => composer.extractSelection()),
    },
    {
      id: "extract-heading",
      group: "Edit",
      title: "Extract heading to a note",
      when: () => noteOpen() && editor.editing(),
      run: () => run(() => composer.extractHeading()),
    },
    {
      id: "merge-into",
      group: "Edit",
      title: "Merge into…",
      when: noteOpen,
      run: () => run(() => composer.mergeInto()),
    },
    {
      id: "fold",
      group: "Edit",
      title: "Fold at the cursor",
      when: noteOpen,
      run: () => foldNote("fold"),
    },
    {
      id: "unfold",
      group: "Edit",
      title: "Unfold at the cursor",
      when: noteOpen,
      run: () => foldNote("unfold"),
    },
    {
      id: "fold-all",
      group: "Edit",
      title: "Fold all",
      when: noteOpen,
      run: () => foldNote("fold-all"),
    },
    {
      id: "unfold-all",
      group: "Edit",
      title: "Unfold all",
      when: noteOpen,
      run: () => foldNote("unfold-all"),
    },
    {
      id: "find",
      group: "Edit",
      title: "Find in note or PDF",
      shortcut: "Mod+F",
      keys: ["Mod+F"],
      when: () => pdfOpen() || (noteOpen() && !editor.editing()),
      run: () => {
        const tab = tabs.activeTab();
        if (tab.view() === "pdf") tab.pdf()?.viewer()?.openFind();
        else tab.viewer?.openFind();
      },
    },
    {
      id: "back",
      group: "Navigate",
      title: "Back",
      shortcut: "Mod+[",
      keys: ["Alt+ArrowLeft"],
      run: () => run(() => doc.back()),
    },
    {
      id: "forward",
      group: "Navigate",
      title: "Forward",
      shortcut: "Mod+]",
      keys: ["Alt+ArrowRight"],
      run: () => run(() => doc.forward()),
    },
  ];
}
