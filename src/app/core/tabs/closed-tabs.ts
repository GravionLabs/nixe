import { computed, signal } from "@angular/core";

import { BaseSourceService } from "../editor/base-source.service";
import type { MindMapStart } from "../file/backend";
import type { HistoryEntry } from "../file/document.service";
import type { PdfPosition } from "../pdf/pdf-position";
import type { TabView } from "./layout";
import { lineOf, type BaseChoice, type Pane, type Tab } from "./tab";

/** How many closed tabs are kept; the oldest one goes first. */
export const CLOSED_TABS_LIMIT = 50;

/** What a closed tab showed, as plain data: it holds neither the tab nor any text of its file. */
export type ClosedContent =
  | {
      kind: "note";
      path: string;
      history: HistoryEntry[];
      index: number;
      /** The editor mode; null for the reading view and for a tab that chose none yet. */
      editor: "live" | "source" | null;
      reading: boolean;
      line: number | null;
      pinned: boolean;
    }
  | {
      kind: "pdf";
      path: string;
      page: number;
      zoom: number | null;
      position: PdfPosition | null | undefined;
    }
  | { kind: "epub"; path: string }
  | { kind: "base"; path: string; choice: BaseChoice; source: boolean }
  | { kind: "image"; path: string }
  | { kind: "skill"; file: string }
  | { kind: "profile"; id: string }
  | { kind: "mind-map"; start: MindMapStart }
  | {
      kind: "view";
      view: Extract<
        TabView,
        "settings" | "health" | "links" | "log" | "config" | "graph" | "review"
      >;
    };

export interface ClosedTab {
  /** The pane the tab was in and its place there. */
  readonly paneId: number;
  readonly index: number;
  readonly content: ClosedContent;
  /** The write of the text the tab still held: the file is read again only after it. */
  readonly saved: Promise<unknown>;
}

/** What `tab` shows; null for an empty tab and for a compare view, which lives in memory only. */
function contentOf(tab: Tab): ClosedContent | null {
  const view = tab.view();
  switch (view) {
    case null: {
      const path = tab.doc.path();
      if (path === null) return null;
      return {
        kind: "note",
        path,
        ...tab.doc.historyState(),
        editor: tab.editor.editing() ? (tab.editor.source() ? "source" : "live") : null,
        reading: tab.editor.reading(),
        line: lineOf(tab),
        pinned: tab.pinned(),
      };
    }
    case "pdf": {
      const file = tab.pdf();
      if (!file) return null;
      const { path, position } = file;
      return { kind: "pdf", path, position, page: file.page(), zoom: file.zoom() };
    }
    case "epub": {
      const book = tab.epub();
      return book && { kind: "epub", path: book.path };
    }
    case "base": {
      const path = tab.base();
      const source = tab.injector.get(BaseSourceService).editing();
      return path === null ? null : { kind: "base", path, choice: tab.baseChoice(), source };
    }
    case "image": {
      const path = tab.image();
      return path === null ? null : { kind: "image", path };
    }
    case "skill": {
      const file = tab.skill();
      return file === null ? null : { kind: "skill", file };
    }
    case "profile": {
      const id = tab.profile();
      return id === null ? null : { kind: "profile", id };
    }
    case "mind-map": {
      const start = tab.mindMap();
      return start && { kind: "mind-map", start };
    }
    case "compare":
      return null;
    default:
      return { kind: "view", view };
  }
}

/** Writes what `tab` holds unsaved; a failed write is reported by the editor itself. */
function save(tab: Tab): Promise<unknown> {
  const { handle, settling } = tab.editor;
  const base = tab.view() === "base" ? tab.injector.get(BaseSourceService) : null;
  return Promise.allSettled([
    settling,
    handle?.dirty() ? handle.flush() : undefined,
    base?.dirty() ? base.flush() : undefined,
  ]);
}

/** The tabs closed in this session, the last one on top. Nothing of it is stored. */
export class ClosedTabs {
  private readonly list = signal<readonly ClosedTab[]>([]);
  private version = 0;
  private tail: Promise<unknown> = Promise.resolve();

  readonly any = computed(() => this.list().length > 0);

  /** Changes when the list is cleared, so a reopen under way can tell that its vault is gone. */
  generation(): number {
    return this.version;
  }

  /**
   * Remembers the tabs of `pane` that close (those `closing` accepts). The first of them ends on
   * top, so reopening them one by one gives each its old place.
   */
  add(pane: Pane, closing: (tab: Tab) => boolean = () => true): void {
    const added: ClosedTab[] = [];
    for (let index = pane.tabs.length - 1; index >= 0; index--) {
      const tab = pane.tabs[index];
      const content = closing(tab) ? contentOf(tab) : null;
      if (content) added.push({ paneId: pane.id, index, content, saved: save(tab) });
    }
    if (added.length) this.list.update((list) => [...list, ...added].slice(-CLOSED_TABS_LIMIT));
  }

  /** The tab closed last, still on the list; null when there is none. */
  last(): ClosedTab | null {
    return this.list().at(-1) ?? null;
  }

  remove(entry: ClosedTab): void {
    this.list.update((list) => list.filter((e) => e !== entry));
  }

  /** The manifest of the profile `id` is gone: its tabs are not brought back. */
  forgetProfile(id: string): void {
    this.list.update((list) =>
      list.filter((e) => e.content.kind !== "profile" || e.content.id !== id),
    );
  }

  clear(): void {
    this.version++;
    this.list.set([]);
  }

  /** Runs `task` after the ones before it: a repeated key press takes one tab after the other. */
  serially(task: () => Promise<void>): Promise<void> {
    const run = this.tail.then(task);
    this.tail = run.catch(() => undefined);
    return run;
  }
}
