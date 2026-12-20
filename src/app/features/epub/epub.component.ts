import type { OnDestroy } from "@angular/core";
import { menuText } from "../../core/highlights/highlight-menu-text";
import { HIGHLIGHT_MESSAGES } from "./epub-highlight-messages";
export { HIGHLIGHT_MESSAGES } from "./epub-highlight-messages";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import {
  HxButton,
  HxList,
  HxListRow,
  HxMenu,
  HxSelectButton,
  HxSelectButtonOption,
  HxToggleButton,
  HxTooltip,
} from "@gravionlabs/helix-ui";
import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
  ViewChild,
} from "@angular/core";
import type {
  FoliateBook,
  FoliateCreateOverlay,
  FoliateDrawAnnotation,
  FoliateRelocate,
  FoliateView,
} from "foliate-js/view.js";

import { CommandRegistry } from "../../core/commands/command-registry";
import type { EpubFlow, EpubReaderHandle, TocNode } from "../../core/epub/epub";
import {
  bookCss,
  bookLayout,
  keepBackgroundImages,
  rangesOverlap,
  singleTransformListener,
  textBounds,
  tocPath,
  tocTree,
  visibleToc,
} from "../../core/epub/epub";
import { EpubService } from "../../core/epub/epub.service";
import type { Highlight } from "../../core/file/backend";
import { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import { HighlightsService } from "../../core/highlights/highlights.service";
import type { RootedPath } from "../../core/workspace/reading-root";
import { clampTocWidth } from "../../core/panel/panel-width";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { EmptyStateComponent } from "../../shared/panel/empty-state.component";
import { PanelResizerComponent } from "../panel-resizer/panel-resizer.component";

/** The keys that turn the page forward and back; Shift+Space goes back. */
const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", " "]);
const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);

/** The selected passage of a book: the section, its document and the range. */
interface BookSelection {
  index: number;
  doc: Document;
  range: Range;
}

/**
 * One book in the main area (ADR 0009): the table of contents at the side and the book, laid out
 * by foliate-js in sandboxed frames (no scripts of the book run), paged or scrolled.
 */
@Component({
  selector: "app-epub",
  imports: [
    EmptyStateComponent,
    HxButton,
    HxList,
    HxListRow,
    HxMenu,
    HxSelectButton,
    HxSelectButtonOption,
    HxToggleButton,
    HxTooltip,
    PanelResizerComponent,
  ],
  templateUrl: "./epub.component.html",
  styleUrls: ["../../shared/panel/tree-list.css", "./epub.component.css"],
  host: {
    "(keydown)": "onKey($event)",
    "(window:blur)": "reclaimFocus()",
  },
})
export class EpubComponent implements OnDestroy, EpubReaderHandle {
  private readonly tab = inject(CURRENT_TAB);
  protected readonly epub = inject(EpubService);
  protected readonly settings = inject(SettingsService);
  private readonly tabs = inject(TabsService);
  private readonly commands = inject(CommandRegistry);
  private readonly store = inject(HighlightsService);
  private readonly notes = inject(HighlightsNoteService);
  private readonly changes = inject(ChangeDetectorRef);
  /** The popup menu of the highlight entries: opened by a right click, a click and the header. */
  // A decorator: the specs run without the compiler transform of signal queries.
  @ViewChild(HxMenu) private highlightMenu?: HxMenu;
  protected readonly menuItems = signal<HxMenuItem[]>([]);
  /** True while this is the shown tab of the focused pane. */
  private readonly active = computed(() => this.tabs.activeTab() === this.tab);

  protected readonly book = this.tab.epub;
  private readonly toc = computed(() => tocTree(this.book()?.book.toc));
  /** The ids of the table of contents from the top down to the entry of the reading position. */
  private readonly path = signal<readonly number[]>([]);
  /** The entries that are folded: their children are hidden. */
  protected readonly folded = signal<ReadonlySet<number>>(new Set());
  protected readonly rows = computed(() => visibleToc(this.toc(), this.folded()));
  /** The entry to mark: the one of the position, or its outermost folded ancestor while hidden. */
  protected readonly marked = computed(() => {
    const path = this.path();
    return path.slice(0, -1).find((id) => this.folded().has(id)) ?? path.at(-1) ?? null;
  });
  /** The label of that entry, for the header and the progress line; empty when no entry holds it. */
  protected readonly chapter = signal("");
  /** The share of the book that is read, 0 to 1; null before the first position. */
  private readonly fraction = signal<number | null>(null);
  /** That share in percent, for the progress line; empty while it is unknown. */
  protected readonly percent = computed(() => {
    const fraction = this.fraction();
    return fraction === null ? "" : `${Math.round(fraction * 100)} %`;
  });
  protected readonly error = signal<string | null>(null);
  /** The width of the reader, which limits the table of contents; 0 until it is laid out. */
  protected readonly readerWidth = signal(0);
  /** The stored width, limited to what this reader has room for. */
  protected readonly tocWidth = computed(() =>
    clampTocWidth(this.settings.epubTocWidth(), this.readerWidth()),
  );

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private view: FoliateView | null = null;
  private bookPath: string | null = null;
  /** The root and the relative path of the open book; null outside every root. */
  private source: RootedPath | null = null;
  /** The stored highlights of the open book; only these are drawn. */
  private highlights: Highlight[] = [];
  private generation = 0;
  /** True once the open book has shown its first position; a jump to a passage waits for it. */
  private ready = false;
  /** The position of the visible text, to stay on it when the styles change. */
  private cfi: string | null = null;
  private css = "";
  private stage: HTMLElement | null = null;
  /** The layout attributes the renderer has: every one that is set lays the book out again. */
  private attributes: Record<string, string> = {};
  /** The gap of the layout is a share of the stage: it follows the width. jsdom has no observer. */
  private readonly resizes =
    typeof ResizeObserver === "function" ? new ResizeObserver(() => this.resized()) : null;
  private readonly styles = new MutationObserver(() => void this.restyle());

  constructor() {
    this.tab.epubReader = this;
    // After the render: the stage is part of the template.
    afterRenderEffect(() => {
      const book = this.book();
      const stage = this.host.nativeElement.querySelector<HTMLElement>(".stage");
      untracked(() => {
        if (book && stage) void this.mount(book.book, book.path, stage);
        else {
          this.generation++;
          this.unmount();
        }
      });
    });
    // A tab that becomes active takes the keys, unless a click or Tab put the focus inside it.
    afterRenderEffect(() => {
      if (!this.active()) return;
      untracked(() => {
        if (!this.host.nativeElement.contains(document.activeElement)) this.focusReader();
      });
    });
    // A new chapter is brought into view, and the current one when the list is shown again;
    // folding by hand does not move the list.
    afterRenderEffect(() => {
      if (!this.settings.epubTocVisible() || this.path().length === 0) return;
      this.host.nativeElement
        .querySelector(".toc .hx-list-row-current")
        ?.scrollIntoView({ block: "nearest" });
    });
    effect(() => {
      this.epub.flow();
      untracked(() => this.layout());
    });
    // The theme and the zoom of the app restyle the open book; the position stays.
    effect(() => {
      this.settings.dark();
      this.settings.zoom();
      untracked(() => void this.restyle());
    });
    // A theme, a snippet and the accent color are `<style>` elements of the head, dark and light is
    // a class of <html>: the colors are read again when the document has them.
    this.styles.observe(document.head, { childList: true, characterData: true, subtree: true });
    this.styles.observe(document.documentElement, { attributes: true });
  }

  ngOnDestroy(): void {
    if (this.tab.epubReader === this) this.tab.epubReader = null;
    this.styles.disconnect();
    this.generation++;
    this.unmount();
  }

  /** The CSS of the book from the values of the theme tokens on this element. */
  private buildCss(): string {
    const style = getComputedStyle(this.host.nativeElement);
    const colors = {
      background: style.getPropertyValue("--h-content-background"),
      text: style.getPropertyValue("--h-text-color"),
      link: style.getPropertyValue("--nixe-link-color"),
      selection: style.getPropertyValue("--nixe-selection-background"),
    };
    return bookCss(colors, this.settings.dark(), this.settings.zoom());
  }

  private resized(): void {
    this.readerWidth.set(this.host.nativeElement.clientWidth);
    this.layout();
  }

  protected toggleToc(): void {
    this.settings.epubTocVisible.update((visible) => !visible);
  }

  /** Sets the layout attributes of the renderer that differ from the ones it has. */
  private layout(): void {
    const renderer = this.view?.renderer;
    const stage = this.stage;
    if (!renderer || !stage) return;
    const style = getComputedStyle(this.host.nativeElement);
    const padding = {
      // The mobile layout narrows the padding of a note, not the margins of a book (#1401).
      x:
        style.getPropertyValue("--nixe-book-padding-x") ||
        style.getPropertyValue("--nixe-content-padding-x"),
      top: style.getPropertyValue("--nixe-content-padding-top"),
    };
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || undefined;
    const attributes = bookLayout(this.epub.flow(), stage.clientWidth, padding, rem);
    for (const [name, value] of Object.entries(attributes)) {
      if (this.attributes[name] === value) continue;
      this.attributes[name] = value;
      renderer.setAttribute(name, value);
    }
  }

  private async restyle(): Promise<void> {
    // A theme or a snippet may change the padding of a note as well.
    this.layout();
    const css = this.buildCss();
    // Most changes of the document leave the book as it is.
    if (css === this.css) return;
    this.css = css;
    const view = this.view;
    if (!view?.renderer?.setStyles) return;
    view.renderer.setStyles(css);
    // The text reflows with the size: go back to the text that was in view.
    const cfi = this.cfi;
    if (cfi === null) return;
    try {
      await view.goTo(cfi);
    } catch {
      // The position stays where foliate-js left it.
    }
  }

  protected readonly flowOptions = [
    { label: $localize`:@@epub.flow.paged:Paged`, value: "paginated" },
    { label: $localize`:@@epub.flow.scrolled:Scrolled`, value: "scrolled" },
  ] satisfies { label: string; value: EpubFlow }[];

  /** The label of the button that folds or unfolds an entry of the table of contents. */
  protected foldLabel(node: TocNode): string {
    const label = node.label;
    return this.folded().has(node.id)
      ? $localize`:@@epub.toc.expand:Expand ${label}:label:`
      : $localize`:@@epub.toc.collapse:Collapse ${label}:label:`;
  }

  protected setFlow(flow: unknown): void {
    this.epub.setFlow(flow as EpubFlow);
  }

  protected toggle(node: TocNode): void {
    const folded = new Set(this.folded());
    if (!folded.delete(node.id)) folded.add(node.id);
    this.folded.set(folded);
  }

  /** Moves the mark to the entry of a position; a new entry unfolds with the ones above it. */
  private locate(tocItem: { href: string } | undefined): void {
    const path = tocPath(this.toc(), tocItem);
    // A page turn within the entry leaves the folds as the reader set them.
    if (path.at(-1) === this.path().at(-1)) return;
    this.path.set(path);
    this.folded.update((folded) => new Set([...folded].filter((id) => !path.includes(id))));
  }

  protected go(href: string): void {
    this.view?.goTo(href).catch(() => undefined);
    this.focusReader();
  }

  protected next(): void {
    this.view?.next().catch(() => undefined);
  }

  protected prev(): void {
    this.view?.prev().catch(() => undefined);
  }

  /**
   * A chapter frame that takes the focus gives it back to the reader: WebKit delivers no events to
   * a frame without `allow-scripts` (bug 218086), so its keys would be lost. Runs when the app
   * window loses the focus and when the reader does: WebKit blurs only the reader at a further
   * click into the text, and the page shows no focused element then.
   */
  protected reclaimFocus(): void {
    // The focused element is set after the event.
    setTimeout(() => {
      // foliate-js keeps the frames in closed shadow roots: the page sees the `<foliate-view>`.
      const stage = this.host.nativeElement.querySelector(".stage");
      const focused = document.activeElement;
      const inBook = focused !== stage && stage?.contains(focused);
      if (inBook || (focused === document.body && this.active())) this.focusReader();
    });
  }

  private focusReader(): void {
    this.host.nativeElement.querySelector<HTMLElement>(".reader")?.focus({ preventScroll: true });
  }

  /**
   * A key pressed in a book frame (Chromium tells them; WebKit keeps the focus on the reader, whose
   * keys reach the page): the frame's keys do not reach the shortcuts of the page, so a bound
   * command runs here; the other keys turn the page.
   */
  private onFrameKey(event: KeyboardEvent): void {
    const command = this.commands.findByKey(event);
    if (command && this.commands.execute(command.id)) {
      event.preventDefault();
      return;
    }
    this.onKey(event);
  }

  /** Space, Page up/down and the arrow keys turn the page; keys typed into a control are left alone. */
  protected onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    // Space on a button or a link activates it.
    const target = event.target;
    if (target instanceof HTMLElement) {
      if (target.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key === " " && target.closest("button, a")) return;
    }
    const forward = NEXT_KEYS.has(event.key) && !(event.key === " " && event.shiftKey);
    const back = PREV_KEYS.has(event.key) || (event.key === " " && event.shiftKey);
    if (!forward && !back) return;
    event.preventDefault();
    if (forward) this.next();
    else this.prev();
  }

  /** The highlights of the book that the view opened; none for a fixed layout or outside the roots. */
  private async loadHighlights(view: FoliateView): Promise<Highlight[]> {
    const at = this.source;
    if (!at || view.isFixedLayout) return [];
    const list = await this.store.list(at.root, at.rel);
    return list.filter((h) => h.kind === "epub" && h.cfi);
  }

  /** The color of a highlight: a theme token, read when it is drawn. */
  private highlightColor(): string | undefined {
    const color = getComputedStyle(this.host.nativeElement)
      .getPropertyValue("--nixe-highlight-color")
      .trim();
    return color || undefined;
  }

  /** The section of a CFI; null for one this book does not have. */
  private sectionOf(view: FoliateView, cfi: string): number | null {
    try {
      return view.resolveCFI(cfi).index;
    } catch {
      return null;
    }
  }

  private async draw(view: FoliateView, cfi: string): Promise<void> {
    try {
      await view.addAnnotation({ value: cfi });
    } catch {
      // A CFI that does not resolve in this book stays stored and is not drawn.
    }
  }

  /** The selected passage, read from the frames when a command runs (no frame events: ADR 0009). */
  private selection(view: FoliateView): BookSelection | null {
    for (const { index, doc } of view.renderer.getContents?.() ?? []) {
      const selection = doc?.getSelection();
      if (!doc || !selection || selection.rangeCount === 0 || selection.isCollapsed) continue;
      const range = textBounds(selection.getRangeAt(0));
      if (range.toString().trim()) return { index, doc, range };
    }
    return null;
  }

  /**
   * The view, the source and the selection a highlight command acts on; null after a message that
   * says why nothing is written.
   */
  private target(): { view: FoliateView; source: RootedPath; selected: BookSelection } | null {
    const view = this.view;
    if (!view) return null;
    if (view.isFixedLayout) return this.refuse(HIGHLIGHT_MESSAGES.fixedLayout);
    const source = this.source;
    if (!source) return this.refuse(HIGHLIGHT_MESSAGES.outsideRoots);
    const selected = this.selection(view);
    if (!selected) return this.refuse(HIGHLIGHT_MESSAGES.noSelection);
    return { view, source, selected };
  }

  private refuse(message: string): null {
    this.store.inform(message);
    return null;
  }

  /** The stored highlight that the selection overlaps, the oldest first; null after a message. */
  private overlapped(view: FoliateView, selected: BookSelection): Highlight | null {
    const found = this.highlights.find((h) => {
      try {
        const { index, anchor } = view.resolveCFI(h.cfi!);
        return index === selected.index && rangesOverlap(selected.range, anchor(selected.doc));
      } catch {
        return false;
      }
    });
    return found ?? this.refuse(HIGHLIGHT_MESSAGES.noHighlight);
  }

  async highlightSelection(withComment: boolean): Promise<void> {
    const target = this.target();
    if (!target) return;
    const { view, source, selected } = target;
    const run = this.generation;
    const cfi = view.getCFI(selected.index, selected.range);
    const quote = selected.range.toString();
    let comment = "";
    if (withComment) {
      const answer = await this.store.askComment(menuText.withCommentTitle);
      if (answer === null) return;
      comment = answer;
    }
    const added = await this.store.add({
      kind: "epub",
      root: source.root,
      path: source.rel,
      cfi,
      quote,
      comment,
    });
    // A failed write draws nothing; a book that closed meanwhile has no overlay for it.
    if (!added || run !== this.generation) return;
    this.highlights = [...this.highlights, added];
    selected.doc.getSelection()?.removeAllRanges();
    await this.draw(view, cfi);
  }

  async editHighlightComment(): Promise<void> {
    const target = this.target();
    if (!target) return;
    const highlight = this.overlapped(target.view, target.selected);
    if (highlight) await this.editComment(highlight);
  }

  private async editComment(highlight: Highlight): Promise<void> {
    const run = this.generation;
    const comment = await this.store.askComment(menuText.editCommentTitle, highlight.comment);
    if (comment === null) return;
    const updated = await this.store.setComment(highlight.id, comment);
    if (!updated || run !== this.generation) return;
    this.highlights = this.highlights.map((h) => (h.id === updated.id ? updated : h));
  }

  async removeHighlight(): Promise<void> {
    const target = this.target();
    if (!target) return;
    const highlight = this.overlapped(target.view, target.selected);
    if (highlight) await this.removeOne(target.view, highlight);
  }

  private async removeOne(view: FoliateView, highlight: Highlight): Promise<void> {
    const run = this.generation;
    const removed = await this.store.remove(highlight, (back) => {
      if (run !== this.generation) return;
      this.highlights = [...this.highlights, back];
      void this.draw(view, back.cfi!);
    });
    if (!removed || run !== this.generation) return;
    this.highlights = this.highlights.filter((h) => h.id !== highlight.id);
    // Another highlight of the same passage keeps the drawing.
    if (this.highlights.some((h) => h.cfi === highlight.cfi)) return;
    try {
      await view.deleteAnnotation({ value: highlight.cfi! });
    } catch {
      // The section is not on screen: nothing is drawn.
    }
  }

  /** The entries for a selection and a highlight; the comment of the highlight comes first. */
  private menuFor(selected: boolean, highlight: Highlight | null): HxMenuItem[] {
    const items: HxMenuItem[] = [];
    if (selected) {
      items.push(
        { label: menuText.highlight, command: () => void this.highlightSelection(false) },
        { label: menuText.withComment, command: () => void this.highlightSelection(true) },
      );
    }
    if (highlight) {
      const view = this.view;
      if (items.length > 0) items.push({ separator: true });
      items.push(
        { label: highlight.comment.trim().slice(0, 200) || menuText.noComment, disabled: true },
        { label: menuText.editComment, command: () => void this.editComment(highlight) },
        { label: menuText.remove, command: () => view && void this.removeOne(view, highlight) },
      );
    }
    return items;
  }

  /** The stored highlight that covers a point of a section document (a click, a right click). */
  private highlightAt(view: FoliateView, doc: Document, x: number, y: number): Highlight | null {
    const index = view.renderer.getContents?.().find((c) => c.doc === doc)?.index;
    if (index === undefined) return null;
    return (
      this.highlights.find((h) => {
        try {
          const found = view.resolveCFI(h.cfi!);
          if (found.index !== index) return false;
          return [...found.anchor(doc).getClientRects()].some(
            (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
          );
        } catch {
          return false;
        }
      }) ?? null
    );
  }

  /** Opens the menu at a point of a frame, in the coordinates of the app. */
  private showMenuAt(doc: Document, event: MouseEvent, items: HxMenuItem[]): void {
    const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
    this.menuItems.set(items);
    // The menu reads its model when it opens.
    this.changes.detectChanges();
    // showAt returns early while the menu is open: close it first, so it moves to the new point.
    this.highlightMenu?.hide(false);
    this.highlightMenu?.showAt(
      { x: (frame?.left ?? 0) + event.clientX, y: (frame?.top ?? 0) + event.clientY },
      this.host.nativeElement.querySelector<HTMLElement>(".reader"),
    );
  }

  /** The entries for a frame event: null (and the menu of the engine) when there is none. */
  private frameMenu(doc: Document, event: MouseEvent, click: boolean): HxMenuItem[] | null {
    const view = this.view;
    if (!view || view.isFixedLayout || !this.source) return null;
    const selected = this.selection(view);
    const here = selected?.doc === doc ? selected : null;
    // A click that ends a selection or follows a link is no click on a highlight.
    if (click && (here || (event.target as Element | null)?.closest?.("a"))) return null;
    const highlight =
      this.highlightAt(view, doc, event.clientX, event.clientY) ??
      (here ? this.highlights.find((h) => this.covers(view, h, here)) : undefined) ??
      null;
    if (!here && !highlight) return null;
    return this.menuFor(here !== null, highlight);
  }

  private covers(view: FoliateView, highlight: Highlight, selected: BookSelection): boolean {
    try {
      const { index, anchor } = view.resolveCFI(highlight.cfi!);
      return index === selected.index && rangesOverlap(selected.range, anchor(selected.doc));
    } catch {
      return false;
    }
  }

  private onFrameContextMenu(doc: Document, event: MouseEvent): void {
    const items = this.frameMenu(doc, event, false);
    if (!items) return;
    event.preventDefault();
    this.showMenuAt(doc, event, items);
  }

  private onFrameClick(doc: Document, event: MouseEvent): void {
    if (event.button !== 0) return;
    const items = this.frameMenu(doc, event, true);
    if (items) this.showMenuAt(doc, event, items);
  }

  /** The header button: the entries for the current selection, on every engine. */
  protected openHighlightMenu(event: Event): void {
    // The commands say why nothing happens without a selection or a highlight.
    this.menuItems.set([
      { label: menuText.highlight, command: () => void this.highlightSelection(false) },
      { label: menuText.withComment, command: () => void this.highlightSelection(true) },
      { separator: true },
      { label: menuText.editComment, command: () => void this.editHighlightComment() },
      { label: menuText.remove, command: () => void this.removeHighlight() },
      { separator: true },
      { label: menuText.createNote, command: () => void this.createNoteFromHighlights() },
    ]);
    this.changes.detectChanges();
    this.highlightMenu?.toggle(event);
  }

  private async mount(book: FoliateBook, path: string, stage: HTMLElement): Promise<void> {
    const run = ++this.generation;
    this.unmount();
    this.error.set(null);
    try {
      const [, { Overlayer }] = await Promise.all([
        import("foliate-js/view.js"),
        import("foliate-js/overlayer.js"),
      ]);
      if (run !== this.generation) return;
      let saved: string | null = null;
      const view = document.createElement("foliate-view") as FoliateView;
      view.className = "book";
      view.addEventListener("relocate", (event) => {
        const detail = (event as CustomEvent<FoliateRelocate>).detail;
        this.locate(detail.tocItem);
        this.chapter.set(detail.tocItem?.label?.trim() ?? "");
        this.fraction.set(Number.isFinite(detail.fraction) ? detail.fraction! : null);
        if (detail.cfi) this.cfi = detail.cfi;
        // The relocation that restores the saved position writes nothing.
        if (!detail.cfi) return;
        const restored = detail.cfi === saved;
        saved = null;
        if (!restored) this.epub.savePosition(path, detail.cfi);
      });
      // The keys of a focused book frame do not reach the page: the frame's document tells them.
      view.addEventListener("load", (event) => {
        const doc = (event as CustomEvent<{ doc: Document }>).detail.doc;
        keepBackgroundImages(doc);
        doc.addEventListener("keydown", (key) => this.onFrameKey(key));
        // Engines that deliver frame events (Chromium, WebView2); WebKit uses the header menu.
        doc.addEventListener("contextmenu", (e) => this.onFrameContextMenu(doc, e));
        doc.addEventListener("click", (e) => this.onFrameClick(doc, e));
        // The outside click of the menu listens on the app's document: it never sees the frame.
        doc.addEventListener("pointerdown", () => this.highlightMenu?.hide(false));
      });
      // A section that is laid out gets an overlay: its highlights are drawn in it again, after a
      // page turn into another chapter and a restyle as well.
      view.addEventListener("create-overlay", (event) => {
        const index = (event as CustomEvent<FoliateCreateOverlay>).detail.index;
        if (run !== this.generation) return;
        for (const cfi of new Set(this.highlights.map((h) => h.cfi!))) {
          if (this.sectionOf(view, cfi) === index) void this.draw(view, cfi);
        }
      });
      view.addEventListener("draw-annotation", (event) => {
        const detail = (event as CustomEvent<FoliateDrawAnnotation>).detail;
        detail.draw(Overlayer.highlight, { color: this.highlightColor() });
      });
      stage.append(view);
      this.view = view;
      this.bookPath = path;
      this.source = this.epub.locate(path);
      this.stage = stage;
      await view.open(singleTransformListener(book));
      if (run !== this.generation) return;
      this.resized();
      this.resizes?.observe(stage);
      this.css = this.buildCss();
      view.renderer.setStyles?.(this.css);
      const [position, highlights] = await Promise.all([
        this.epub.position(path),
        this.loadHighlights(view),
      ]);
      // A load that ends after the tab switched to another book draws nothing there.
      if (run !== this.generation) return;
      this.highlights = highlights;
      // A passage link wins over the saved position; its relocation is saved like a page turn.
      const target = this.tab.epubTarget;
      this.tab.epubTarget = null;
      const last = target ?? position;
      saved = target ? null : position;
      await view.init({ lastLocation: last, showTextStart: last === null });
      this.ready = true;
      if (run === this.generation && this.active()) this.focusReader();
    } catch (err) {
      if (run === this.generation) this.error.set(String(err instanceof Error ? err.message : err));
    }
  }

  /**
   * Writes or updates the note with the highlights of the book and opens it (#826). A book outside
   * every root has no highlights and no note.
   */
  async createNoteFromHighlights(): Promise<void> {
    const book = this.book();
    const source = this.source;
    if (!book) return;
    if (!source) {
      this.refuse(HIGHLIGHT_MESSAGES.outsideRoots);
      return;
    }
    await this.notes.createNote({
      kind: "epub",
      root: source.root,
      path: source.rel,
      title: book.title,
    });
  }

  /** Jumps to the passage a link asked for; before the book is shown, `mount` does it. */
  async showTarget(): Promise<void> {
    const view = this.view;
    const cfi = this.tab.epubTarget;
    if (!view || !this.ready || !cfi) return;
    this.tab.epubTarget = null;
    try {
      await view.goTo(cfi);
    } catch {
      this.store.inform(HIGHLIGHT_MESSAGES.notInBook);
    }
  }

  private unmount(): void {
    const view = this.view;
    this.view = null;
    this.ready = false;
    if (this.bookPath !== null) this.epub.flushPosition(this.bookPath);
    this.bookPath = null;
    this.source = null;
    this.highlights = [];
    this.cfi = null;
    this.stage = null;
    this.attributes = {};
    this.resizes?.disconnect();
    if (!view) return;
    try {
      view.close();
    } catch {
      // A view that never opened has nothing to close.
    }
    view.remove();
    this.path.set([]);
    this.folded.set(new Set());
    this.chapter.set("");
    this.fraction.set(null);
  }
}
