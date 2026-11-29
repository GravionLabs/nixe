import type { OnDestroy } from "@angular/core";
import { HxButton, HxList, HxListRow, HxToggleButton, HxTooltip } from "@gravionlabs/helix-ui";
import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import type { FoliateBook, FoliateRelocate, FoliateView } from "foliate-js/view.js";

import type { EpubFlow, TocNode } from "../../core/epub/epub";
import {
  bookCss,
  bookLayout,
  keepBackgroundImages,
  tocPath,
  tocTree,
  visibleToc,
} from "../../core/epub/epub";
import { EpubService } from "../../core/epub/epub.service";
import { clampTocWidth } from "../../core/panel/panel-width";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { EmptyStateComponent } from "../../shared/panel/empty-state.component";
import { PanelResizerComponent } from "../panel-resizer/panel-resizer.component";

/** The keys that turn the page forward and back; Shift+Space goes back. */
const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", " "]);
const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);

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
export class EpubComponent implements OnDestroy {
  private readonly tab = inject(CURRENT_TAB);
  protected readonly epub = inject(EpubService);
  protected readonly settings = inject(SettingsService);
  private readonly tabs = inject(TabsService);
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
  private generation = 0;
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
    // A tab that becomes active takes the keys, unless the focus is inside it already (a click or
    // the Tab key into the other pane of a split).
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
      x: style.getPropertyValue("--nixe-content-padding-x"),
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

  protected setFlow(flow: EpubFlow): void {
    this.epub.setFlow(flow);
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

  private async mount(book: FoliateBook, path: string, stage: HTMLElement): Promise<void> {
    const run = ++this.generation;
    this.unmount();
    this.error.set(null);
    try {
      await import("foliate-js/view.js");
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
        doc.addEventListener("keydown", (key) => this.onKey(key));
      });
      stage.append(view);
      this.view = view;
      this.bookPath = path;
      this.stage = stage;
      await view.open(book);
      if (run !== this.generation) return;
      this.resized();
      this.resizes?.observe(stage);
      this.css = this.buildCss();
      view.renderer.setStyles?.(this.css);
      const last = await this.epub.position(path);
      if (run !== this.generation) return;
      saved = last;
      await view.init({ lastLocation: last, showTextStart: last === null });
      if (run === this.generation && this.active()) this.focusReader();
    } catch (err) {
      if (run === this.generation) this.error.set(String(err instanceof Error ? err.message : err));
    }
  }

  private unmount(): void {
    const view = this.view;
    this.view = null;
    if (this.bookPath !== null) this.epub.flushPosition(this.bookPath);
    this.bookPath = null;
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
