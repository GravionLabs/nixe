import { BaseSourceService } from "../editor/base-source.service";
import { backend } from "../file/backend";
import { joinPath } from "../markdown/paths";
import type { ClosedContent, ClosedTab } from "./closed-tabs";
import { MAX_TABS } from "./layout";
import type { FileOpener } from "./pdf-opener";
import type { Tab } from "./tab";
import type { TabsService } from "./tabs.service";

/** What opens the tabs that `TabsService` does not open itself. */
export interface ReaderOpeners {
  readonly epub: FileOpener;
  readonly pdf: FileOpener;
}

/** The file `content` shows; null for what has no file (a view, a profile, a mind map of a search). */
function fileOf(content: ClosedContent, vault: string | null): string | null {
  switch (content.kind) {
    case "skill":
      return vault === null ? null : joinPath(vault, content.file);
    case "mind-map": {
      const { start } = content;
      return "note" in start ? joinPath(start.note.root, start.note.path) : null;
    }
    case "view":
    case "profile":
      return null;
    default:
      return content.path;
  }
}

/**
 * Brings back the tab closed last, in its pane (or the focused one when that is gone) and at its
 * place. A tab whose file no longer exists is dropped and the one before it is taken.
 */
export function reopenClosedTab(
  tabs: TabsService,
  readers: ReaderOpeners,
  vault: () => string | null,
): Promise<void> {
  const { closed } = tabs;
  return closed.serially(async () => {
    const generation = closed.generation();
    for (let entry = closed.last(); entry; entry = closed.last()) {
      await entry.saved;
      const file = fileOf(entry.content, vault());
      const exists = file === null || (await backend.pathExists(file).catch(() => true));
      // Another vault was opened meanwhile: the list is its own again.
      if (closed.generation() !== generation) return;
      if (exists) return reopen(tabs, readers, entry);
      closed.remove(entry);
    }
  });
}

async function reopen(tabs: TabsService, readers: ReaderOpeners, entry: ClosedTab): Promise<void> {
  const paneId = tabs.panes().some((p) => p.id === entry.paneId)
    ? entry.paneId
    : tabs.focusedPane().id;
  const pane = () => tabs.panes().find((p) => p.id === paneId)!;
  // A full pane fails here, before the entry leaves the list.
  if (pane().tabs.length >= MAX_TABS)
    throw new Error($localize`:@@tabs.error.maxTabs:At most ${MAX_TABS}:max: tabs can be open.`);
  tabs.closed.remove(entry);
  // The one empty tab of a pane that lost its last tab makes room for the reopened one.
  const [first, ...more] = pane().tabs;
  const empty = !more.length && first.view() === null && first.doc.path() === null ? first : null;
  const known = new Set(tabs.panes().flatMap((p) => p.tabs));
  tabs.focusPane(paneId);
  const tab = await show(tabs, readers, entry.content, known);
  // Nothing new: the file is open already and its tab is shown now.
  if (!tab || known.has(tab)) return;
  const at = tabs.panes().find((p) => p.tabs.includes(tab));
  if (!at || !tabs.panes().some((p) => p.id === paneId)) return;
  if (at.id !== paneId) tabs.moveTabToPane(at.id, tab.id, paneId, entry.index);
  if (empty && empty !== tab) tabs.closeTab(paneId, empty.id);
  const from = pane().tabs.indexOf(tab);
  tabs.moveTab(paneId, from, Math.min(entry.index, pane().tabs.length - 1));
  // Moving a tab pins it: a preview tab stays one, unless the pane has another by now.
  if (entry.content.kind === "note")
    tab.pinned.set(entry.content.pinned || pane().tabs.some((t) => t !== tab && tabs.isPreview(t)));
  // The watch follows the note that is shown now.
  if (tabs.activeTab() === tab) tabs.activate(paneId, tab.id);
}

/**
 * Opens `content` in the focused pane; returns the tab that shows it, or null when none does.
 * `known` are the tabs that were open before.
 */
async function show(
  tabs: TabsService,
  readers: ReaderOpeners,
  content: ClosedContent,
  known: ReadonlySet<Tab>,
): Promise<Tab | null> {
  switch (content.kind) {
    case "note":
      return showNote(tabs, content);
    case "pdf": {
      const tab = await readers.pdf.open(content.path);
      const file = tab?.pdf();
      // A tab that was open already has its viewer: its place is left alone.
      if (file && !file.viewer() && file.position === undefined) {
        file.page.set(content.page);
        file.zoom.set(content.zoom);
        file.position = content.position;
      }
      return tab;
    }
    case "epub":
      return readers.epub.open(content.path);
    case "base": {
      const tab = tabs.openBase(content.path);
      // A tab that was open already keeps its view and mode.
      if (known.has(tab)) return tab;
      tab.baseChoice.set(content.choice);
      // A file that cannot be edited shows the view, as `editBase` does.
      if (content.source) await tab.injector.get(BaseSourceService).showSource(content.path);
      return tab;
    }
    case "image":
      return tabs.openImage(content.path);
    case "skill":
      return tabs.openSkill(content.file);
    case "profile":
      return tabs.openProfile(content.id);
    case "mind-map":
      return tabs.openMindMap(content.start);
    case "view":
      return tabs.openView(content.view);
  }
}

async function showNote(
  tabs: TabsService,
  note: Extract<ClosedContent, { kind: "note" }>,
): Promise<Tab> {
  const paneId = tabs.focusedPane().id;
  const tab = tabs.newTab();
  // The mode is set before the note arrives, so the pane does not choose the default one.
  if (note.editor) {
    tab.editor.applyMode(note.editor);
    tab.editor.editing.set(true);
  } else if (note.reading) tab.editor.applyMode("reading");
  try {
    await tab.doc.open(note.path, { addToHistory: false, watch: false });
    if (note.editor && !(await backend.isUtf8File(note.path).catch(() => false)))
      tab.editor.editing.set(false);
  } catch (error) {
    tabs.closeTab(paneId, tab.id);
    throw error;
  }
  const path = tab.doc.path()!;
  const usable = note.history[note.index]?.path === path;
  tab.doc.restoreHistory(
    usable ? note.history : [{ path, line: null, anchor: null }],
    usable ? note.index : 0,
  );
  tab.scrollLine = note.line;
  if (tab.editor.editing()) tab.editor.startLine.set(note.line);
  else tab.doc.pendingLine.set(note.line);
  return tab;
}
