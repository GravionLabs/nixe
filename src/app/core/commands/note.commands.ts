import { inject } from "@angular/core";
import { PaletteService } from "./palette.service";
import { scriptsSupported } from "../scripts/scripts-platform";
import { WorkspaceService } from "../workspace/workspace.service";
import { DocumentService } from "../file/document.service";
import { TabsService } from "../tabs/tabs.service";
import { EditorService } from "../editor/editor.service";
import { BookmarksService } from "../bookmarks/bookmarks.service";
import { SavedSearchesService } from "../index/saved-searches.service";
import { GraphService } from "../graph/graph.service";
import { MindMapService } from "../mind-map/mind-map.service";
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
  const savedSearches = inject(SavedSearchesService);
  const shell = inject(ShellService);
  const composer = inject(ComposerService);
  const actions = inject(AppActionsService);
  // Injected here, at app start, so the note of the local graph is followed from the first one on.
  const graph = inject(GraphService);
  const mindMaps = inject(MindMapService);
  const run = (action: () => Promise<unknown>) => actions.run(action);
  const showToast = (message: string) => actions.showToast(message);
  const desktop = scriptsSupported();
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
      title: $localize`:@@command.quickSwitcher:Quick switcher`,
      shortcut: "Mod+O",
      keys: ["Mod+O"],
      when: inVault,
      run: () => palette.open(),
    },
    {
      id: "bookmark-note",
      icon: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z",
      active: () => bookmarks.noteBookmarked(),
      group: "Navigate",
      title: $localize`:@@command.bookmarkTheNoteOrRemoveIt:Bookmark the note (or remove it)`,
      when: noteOpen,
      run: () => bookmarks.toggleNote(),
    },
    {
      id: "bookmark-heading",
      group: "Navigate",
      title: $localize`:@@command.bookmarkTheHeadingAtTheTopOrRemoveIt:Bookmark the heading at the top (or remove it)`,
      when: noteOpen,
      run: () =>
        void (
          bookmarks.bookmarkCurrentHeading() ||
          showToast($localize`:@@command.bookmark.noHeading:The note has no heading.`)
        ),
    },
    {
      id: "bookmark-search",
      group: "Navigate",
      title: $localize`:@@command.bookmarkTheSearchOrRemoveIt:Bookmark the search (or remove it)`,
      when: inVault,
      run: () =>
        void (
          bookmarks.bookmarkSearch() ||
          showToast($localize`:@@command.bookmark.emptySearch:The search is empty.`)
        ),
    },
    {
      id: "save-search",
      group: "Navigate",
      title: $localize`:@@command.saveSearch:Save search`,
      when: inVault,
      run: () =>
        void (
          savedSearches.askName() ||
          showToast($localize`:@@command.saveSearch.empty:The search is empty.`)
        ),
    },
    {
      id: "show-bookmarks",
      group: "Navigate",
      title: $localize`:@@command.showBookmarks:Show bookmarks`,
      shortcut: "Mod+Alt+M",
      keys: ["Mod+Alt+M"],
      when: inVault,
      run: () => shell.show("bookmarks"),
    },
    {
      id: "show-bases",
      group: "Navigate",
      title: $localize`:@@command.showBases:Show bases`,
      shortcut: "Mod+Alt+B",
      keys: ["Mod+Alt+B"],
      when: inVault,
      run: () => shell.show("bases"),
    },
    {
      id: "show-tasks",
      group: "Navigate",
      title: $localize`:@@command.showTasks:Show tasks`,
      when: inVault,
      run: () => shell.show("tasks"),
    },
    {
      id: "show-tags",
      group: "Navigate",
      title: $localize`:@@command.showTags:Show tags`,
      when: () => desktop && inVault(),
      run: () => shell.show("tags"),
    },
    {
      id: "show-links",
      group: "Navigate",
      title: $localize`:@@command.showLinks:Show links`,
      shortcut: "Mod+Alt+L",
      keys: ["Mod+Alt+L"],
      when: inVault,
      run: () => run(async () => void tabs.openView("links")),
    },
    {
      id: "show-graph",
      group: "Navigate",
      title: $localize`:@@command.showGraph:Show graph`,
      when: () => desktop && inVault(),
      run: () => run(async () => void tabs.openView("graph")),
    },
    {
      id: "show-local-graph",
      group: "Navigate",
      title: $localize`:@@command.showLocalGraph:Show local graph`,
      when: () => desktop && inVault(),
      run: () => run(async () => graph.showLocal(tabs.openView("graph"))),
    },
    {
      id: "create-mind-map",
      group: "Navigate",
      title: $localize`:@@command.createMindMap:Create mind map of this note`,
      when: () => desktop && mindMaps.startOfNote(doc.path()) !== null,
      run: () => run(async () => mindMaps.openNote(doc.path())),
    },
    {
      id: "extract-selection",
      icon: "M4 8V4h4M16 4h4v4M4 16v4h4M12 16h9M17 12l4 4-4 4",
      group: "Edit",
      title: $localize`:@@command.extractSelectionToANote:Extract selection to a note`,
      when: () => noteOpen() && editor.editing(),
      run: () => run(() => composer.extractSelection()),
    },
    {
      id: "extract-heading",
      icon: "M5 5v14M13 5v14M5 12h8M16 12h5M18 9l3 3-3 3",
      group: "Edit",
      title: $localize`:@@command.extractHeadingToANote:Extract heading to a note`,
      when: () => noteOpen() && editor.editing(),
      run: () => run(() => composer.extractHeading()),
    },
    {
      id: "merge-into",
      icon: "M6 3v6l6 6v6M18 3v6l-6 6",
      group: "Edit",
      title: $localize`:@@command.mergeInto:Merge into…`,
      when: noteOpen,
      run: () => run(() => composer.mergeInto()),
    },
    {
      id: "fold",
      group: "Edit",
      title: $localize`:@@command.foldAtTheCursor:Fold at the cursor`,
      when: noteOpen,
      run: () => foldNote("fold"),
    },
    {
      id: "unfold",
      group: "Edit",
      title: $localize`:@@command.unfoldAtTheCursor:Unfold at the cursor`,
      when: noteOpen,
      run: () => foldNote("unfold"),
    },
    {
      id: "fold-all",
      group: "Edit",
      title: $localize`:@@command.foldAll:Fold all`,
      when: noteOpen,
      run: () => foldNote("fold-all"),
    },
    {
      id: "unfold-all",
      group: "Edit",
      title: $localize`:@@command.unfoldAll:Unfold all`,
      when: noteOpen,
      run: () => foldNote("unfold-all"),
    },
    {
      id: "find",
      group: "Edit",
      title: $localize`:@@command.findInNoteOrPdf:Find in note or PDF`,
      shortcut: "Mod+F",
      keys: ["Mod+F"],
      when: () => pdfOpen() || noteOpen(),
      run: () => {
        const tab = tabs.activeTab();
        if (tab.view() === "pdf") tab.pdf()?.viewer()?.openFind();
        else if (editor.editing()) editor.handle?.find?.();
        else tab.viewer?.openFind();
      },
    },
    {
      id: "back",
      group: "Navigate",
      title: $localize`:@@command.back:Back`,
      shortcut: "Mod+[",
      keys: ["Alt+ArrowLeft"],
      run: () => run(() => doc.back()),
    },
    {
      id: "forward",
      group: "Navigate",
      title: $localize`:@@command.forward:Forward`,
      shortcut: "Mod+]",
      keys: ["Alt+ArrowRight"],
      run: () => run(() => doc.forward()),
    },
  ];
}
