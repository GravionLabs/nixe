import type { Injector, WritableSignal } from "@angular/core";
import { InjectionToken } from "@angular/core";

import type { CompareInput } from "../compare/compare";
import type { EditorService } from "../editor/editor.service";
import type { EpubBook, EpubReaderHandle } from "../epub/epub";
import type { BaseSort, MindMapStart } from "../file/backend";
import type { DocumentService } from "../file/document.service";
import type { HighlightTarget } from "../highlights/highlights.service";
import type { OutlineService } from "../outline/outline.service";
import type { PdfFile } from "../pdf/pdf-file";
import type { TabView } from "./layout";

/** What the viewer of a tab offers to the app. */
export interface ViewerHandle {
  topLine(): number | null;
  openFind(): void;
  fold(action: "fold" | "unfold" | "fold-all" | "unfold-all"): void;
  /** The highlights of the shown note when it is a link note (#827); null for any other note. */
  linkHighlights?(): HighlightTarget | null;
}

export interface BaseChoice {
  /** The chosen view, by its place and name; null for the default one. */
  view: { index: number; name: string | null } | null;
  /** The sort of a clicked column header. */
  sort: BaseSort | null;
}

/**
 * One note view. Every tab has its own document, editor and outline state (its own injector), so
 * back/forward history, scroll position and viewer/editor mode belong to the tab.
 */
export interface Tab {
  readonly id: number;
  readonly injector: Injector;
  readonly doc: DocumentService;
  readonly editor: EditorService;
  readonly outline: OutlineService;
  /**
   * The view this tab shows instead of a note (settings, vault health); null for a note or an empty
   * tab. The tab keeps an empty document, so it never reaches the note history. Opening a note in
   * it turns it back into a note tab.
   */
  readonly view: WritableSignal<TabView | null>;
  /**
   * False for the preview tab (#416): the next preview open replaces its note. A tab is pinned when
   * it is created by the user (`+`, Ctrl+click, double click) and when it shows a view; an edit, a
   * save, moving the tab or a double click on its title pins a preview tab.
   */
  readonly pinned: WritableSignal<boolean>;
  /** What the compare view of this tab shows; set together with the view `compare`. */
  readonly compare: WritableSignal<CompareInput | null>;
  /** The book the epub view of this tab shows; set together with the view `epub` (#487). */
  readonly epub: WritableSignal<EpubBook | null>;
  /**
   * The PDF the pdf view of this tab shows, with its viewer while the tab is shown; set together
   * with the view `pdf` (#833). The tab owns the document: it is destroyed when the tab closes or
   * a note opens in it.
   */
  readonly pdf: WritableSignal<PdfFile | null>;
  /** The path of the `.base` file the base view of this tab shows; set with the view `base`. */
  readonly base: WritableSignal<string | null>;
  /** The vault-relative path of the `SKILL.md` the skill view of this tab shows; set with the view `skill`. */
  readonly skill: WritableSignal<string | null>;
  /** The path of the image the image view of this tab shows; set with the view `image`. */
  readonly image: WritableSignal<string | null>;
  /** Where the mind map of this tab starts; set with the view `mind-map`. */
  readonly mindMap: WritableSignal<MindMapStart | null>;
  /** The id of the own profile whose manifest this tab edits; set with the view `profile`. */
  readonly profile: WritableSignal<string | null>;
  /** What was chosen in the base view of this tab; it is never written to the file. */
  readonly baseChoice: WritableSignal<BaseChoice>;
  /** A new base asks for its name: the base view starts its inline rename once, then clears it. */
  readonly baseNaming: WritableSignal<boolean>;
  /** Set by the pane while the viewer of the tab is shown. */
  viewer: ViewerHandle | null;
  /** Set by the EPUB reader while it shows the book of the tab; the highlight commands use it. */
  epubReader: EpubReaderHandle | null;
  /**
   * The CFI the reader of this tab opens at, instead of the saved position (#825): set by a
   * passage link, taken by the reader when it has shown it.
   */
  epubTarget: string | null;
  /** 1-based first visible line, kept while the tab is not shown. */
  scrollLine: number | null;
}

/** The first visible line of the tab: of its viewer or editor, else the one kept while hidden. */
export function lineOf(tab: Tab): number | null {
  return (
    tab.viewer?.topLine() ?? tab.editor.handle?.topLine() ?? tab.scrollLine ?? tab.doc.pendingLine()
  );
}

export interface Pane {
  readonly id: number;
  readonly tabs: readonly Tab[];
  readonly activeId: number;
}

/** Which tabs a close of several takes: all but the chosen one, those after it, or all. */
export type CloseScope = "others" | "right" | "all";

/** The tab a pane component belongs to; provided by the tab's injector. */
export const CURRENT_TAB = new InjectionToken<Tab>("CURRENT_TAB");
