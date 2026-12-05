import type { HxMenuItem } from "@gravionlabs/helix-ui";

import type { Highlight } from "../../core/file/backend";
import type { TextPart } from "../../core/find/find-core";
import type { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import type { HighlightsService } from "../../core/highlights/highlights.service";
import type { TextModel, TextSpan } from "../../core/highlights/text-quote";
import { buildText, findQuote, quoteOf, slicesOf } from "../../core/highlights/text-quote";
import { splitFrontmatter } from "../../core/markdown/frontmatter";
import { basename } from "../../core/markdown/paths";
import type { RootedPath } from "../../core/workspace/reading-root";

/** The messages of the highlight commands in a link note when they write nothing (#827). */
export const LINK_HIGHLIGHT_MESSAGES = {
  // Getters: the text is looked up when it is shown, after the translation is loaded.
  get notLinkNote(): string {
    return $localize`:@@viewer.highlight.notLinkNote:Only the reader text of a saved link can be highlighted`;
  },
  get outsideRoots(): string {
    return $localize`:@@viewer.highlight.outsideRoots:Only a link note in the vault or a folder of the workspace can be highlighted`;
  },
  get noSelection(): string {
    return $localize`:@@viewer.highlight.noSelection:Select a passage of the reader text first`;
  },
  get outsideArchive(): string {
    return $localize`:The heading name stays as it is in the note@@viewer.highlight.outsideArchive:Only the reader text under ## Archive can be highlighted`;
  },
  get noHighlight(): string {
    return $localize`:@@viewer.highlight.noHighlight:The selection is in no highlight`;
  },
  get notFound(): string {
    return $localize`:@@viewer.highlight.notFound:The passage of the highlight is no longer in the reader text`;
  },
  get gone(): string {
    return $localize`:@@viewer.highlight.gone:The highlight no longer exists`;
  },
};

/** The class of the `<mark>` elements a highlight is drawn with. */
export const HIGHLIGHT_MARK = "nixe-highlight";

/** The heading of the reader text, as `links::cards::has_reader_text` finds it. */
const ARCHIVE_HEADING = "## Archive";

/** Text that is no reader text of the note: drawings, controls and embedded notes. */
const SKIP =
  "svg, script, style, button, input, .mermaid-diagram, .base-block, [data-embed], .embed-body, .code-tools, .fold-marker, .katex-mathml";

const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, pre, td, th, blockquote, div, dt, dd, summary";

/** The 0-based line of `## Archive` in a note (its frontmatter left out); null without one. */
export function archiveLine(text: string): number | null {
  const line = splitFrontmatter(text)
    .body.split("\n")
    .findIndex((l) => l.trimEnd() === ARCHIVE_HEADING);
  return line < 0 ? null : line;
}

/** True for a note with `type: link` (docs/links.md). */
export function isLinkNote(text: string): boolean {
  return splitFrontmatter(text).data["type"] === "link";
}

/** What the viewer gives the highlights of its note. */
export interface LinkHighlightsHost {
  /** The element the note is rendered into. */
  content(): HTMLElement;
  /** The path and the text of the shown note. */
  path(): string | null;
  text(): string;
  /** The root and the path relative to it (`locateInRoots`); null outside every root. */
  locate(path: string): RootedPath | null;
  store: HighlightsService;
  notes: HighlightsNoteService;
}

/** The link note whose highlights are loaded. */
interface LinkSource {
  root: string;
  path: string;
  url: string | null;
  title: string;
}

/** The selection in the reader text: its span in the text model and the anchor. */
interface ReaderSelection {
  span: TextSpan;
  quote: string;
  prefix: string;
  suffix: string;
}

/**
 * Highlights of the reader text of a link note in the reading view (#827, docs/highlights.md): the
 * text under `## Archive` is anchored by text quote (quote, prefix, suffix) and the found passages
 * are wrapped in `<mark>` elements after every render. The note file is never changed.
 */
export class LinkHighlights {
  private highlights: Highlight[] = [];
  /** True while the shown note is a link note; `source` is null for one outside every root. */
  private linkNote = false;
  private source: LinkSource | null = null;
  /** Where each highlight was found at the last draw. */
  private readonly spans = new Map<string, TextSpan>();
  /** Counts the loads: one that ends after another note opened is dropped. */
  private run = 0;
  /** The path whose highlights are loaded; null while a load is running. */
  private loadedPath: string | null = null;

  constructor(private readonly host: LinkHighlightsHost) {}

  /** True when the shown note is a link note: the highlight commands act on it. */
  active(): boolean {
    return this.linkNote;
  }

  /** True when the highlights of `path` are loaded. */
  loaded(path: string | null): boolean {
    return path !== null && this.loadedPath === path;
  }

  /** True when a highlight of the shown note has the id (also one whose passage is not found). */
  has(id: string): boolean {
    return this.highlights.some((h) => h.id === id);
  }

  /** Loads the highlights of the shown note; false when another load came meanwhile. */
  async load(): Promise<boolean> {
    const run = ++this.run;
    const path = this.host.path();
    const text = this.host.text();
    this.loadedPath = null;
    this.highlights = [];
    this.spans.clear();
    this.linkNote = path !== null && isLinkNote(text);
    this.source = this.linkNote && path ? this.sourceOf(path, text) : null;
    const source = this.source;
    if (source) {
      const list = await this.host.store.list(source.root, source.path, source.url);
      if (run !== this.run) return false;
      this.highlights = list.filter((h) => h.kind === "link" && h.quote);
    }
    this.loadedPath = path;
    return true;
  }

  private sourceOf(path: string, text: string): LinkSource | null {
    const at = this.host.locate(path);
    if (!at) return null;
    const { data } = splitFrontmatter(text);
    const url = typeof data["url"] === "string" && data["url"] ? data["url"] : null;
    const title =
      typeof data["title"] === "string" && data["title"].trim()
        ? data["title"].trim()
        : basename(path).replace(/\.md$/iu, "");
    return { root: at.root, path: at.rel, url, title };
  }

  /** The heading element of `## Archive` in the rendered note; null without one. */
  private heading(): HTMLElement | null {
    const line = archiveLine(this.host.text());
    if (line === null) return null;
    return this.host.content().querySelector<HTMLElement>(`:scope > [data-line="${line}"]`);
  }

  /** The text nodes of the reader text: everything after the heading, without embeds and drawings. */
  private nodes(heading: HTMLElement): Text[] {
    const root = this.host.content();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        heading.contains(node) ||
        !(heading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) ||
        node.parentElement?.closest(SKIP)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    const nodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    return nodes;
  }

  private model(nodes: readonly Text[]): TextModel {
    const root = this.host.content();
    const groups = new Map<Element, number>();
    const parts: TextPart[] = nodes.map((node) => {
      const block = node.parentElement?.closest(BLOCKS) ?? root;
      if (!groups.has(block)) groups.set(block, groups.size);
      return { text: node.data, group: groups.get(block)! };
    });
    return buildText(parts);
  }

  /** Removes the marks; the text of the note is put back together. */
  clear(): void {
    for (const mark of Array.from(
      this.host.content().querySelectorAll<HTMLElement>(`mark.${HIGHLIGHT_MARK}`),
    )) {
      const parent = mark.parentNode;
      // Its children, not its text: a find hit inside it stays.
      mark.replaceWith(...Array.from(mark.childNodes));
      parent?.normalize();
    }
  }

  /**
   * Draws the loaded highlights into the rendered note, after removing the marks that are there, so
   * a render never draws one twice. A highlight whose quote is not found is not drawn.
   */
  draw(): void {
    this.clear();
    this.spans.clear();
    // Until the highlights of the shown note are loaded, those of the note before are none of its.
    if (!this.linkNote || !this.loaded(this.host.path()) || this.highlights.length === 0) return;
    const heading = this.heading();
    if (!heading) return;
    const text = this.model(this.nodes(heading)).text;
    for (const highlight of this.highlights) {
      const span = findQuote(text, {
        quote: highlight.quote,
        prefix: highlight.prefix ?? "",
        suffix: highlight.suffix ?? "",
      });
      if (!span) continue;
      this.spans.set(highlight.id, span);
      // The marks of the highlights before split the text nodes: they are read again.
      const nodes = this.nodes(heading);
      this.wrap(nodes, this.model(nodes), span, highlight);
    }
  }

  private wrap(nodes: readonly Text[], model: TextModel, span: TextSpan, highlight: Highlight) {
    // From the end, so the offsets of the earlier slices stay valid.
    for (const slice of slicesOf(model, span).reverse()) {
      const range = document.createRange();
      range.setStart(nodes[slice.part]!, slice.from);
      range.setEnd(nodes[slice.part]!, slice.to);
      const mark = document.createElement("mark");
      mark.className = HIGHLIGHT_MARK;
      mark.dataset["highlightId"] = highlight.id;
      range.surroundContents(mark);
    }
  }

  /** Scrolls to the first mark of the highlight `id`; false when it is not drawn. */
  scrollTo(id: string): boolean {
    const mark = this.host
      .content()
      .querySelector<HTMLElement>(`mark.${HIGHLIGHT_MARK}[data-highlight-id="${CSS.escape(id)}"]`);
    mark?.scrollIntoView({ block: "center" });
    return mark !== null;
  }

  /** The selection in the reader text, or the message that says why there is none. */
  private selection(): ReaderSelection | string {
    const root = this.host.content();
    const selection = root.ownerDocument.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed)
      return LINK_HIGHLIGHT_MESSAGES.noSelection;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return LINK_HIGHLIGHT_MESSAGES.noSelection;
    const heading = this.heading();
    if (!heading) return LINK_HIGHLIGHT_MESSAGES.outsideArchive;
    const after = document.createRange();
    after.setStartAfter(heading);
    if (range.compareBoundaryPoints(Range.START_TO_START, after) < 0)
      return LINK_HIGHLIGHT_MESSAGES.outsideArchive;
    const nodes = this.nodes(heading);
    const model = this.model(nodes);
    let start = -1;
    let end = -1;
    nodes.forEach((node, part) => {
      if (!range.intersectsNode(node)) return;
      const at = model.offsets[part]!;
      if (start < 0) start = at[node === range.startContainer ? range.startOffset : 0]!;
      end = at[node === range.endContainer ? range.endOffset : node.data.length]!;
    });
    const anchor = start < 0 ? null : quoteOf(model.text, { start, end });
    if (!anchor) return LINK_HIGHLIGHT_MESSAGES.noSelection;
    const quoted = model.text.indexOf(anchor.quote, start);
    return { ...anchor, span: { start: quoted, end: quoted + anchor.quote.length } };
  }

  /** The selection, or null after a message that says why nothing is written. */
  private target(): { source: LinkSource; selected: ReaderSelection } | null {
    if (!this.linkNote) return this.refuse(LINK_HIGHLIGHT_MESSAGES.notLinkNote);
    const source = this.source;
    if (!source) return this.refuse(LINK_HIGHLIGHT_MESSAGES.outsideRoots);
    const selected = this.selection();
    if (typeof selected === "string") return this.refuse(selected);
    return { source, selected };
  }

  private refuse(message: string): null {
    this.host.store.inform(message);
    return null;
  }

  /** The oldest drawn highlight that shares text with the selection. */
  private overlapping(selected: ReaderSelection): Highlight | null {
    return (
      this.highlights.find((h) => {
        const span = this.spans.get(h.id);
        return (
          span !== undefined && span.start < selected.span.end && selected.span.start < span.end
        );
      }) ?? null
    );
  }

  async highlightSelection(withComment: boolean): Promise<void> {
    const target = this.target();
    if (!target) return;
    const { source, selected } = target;
    const run = this.run;
    let comment = "";
    if (withComment) {
      const answer = await this.host.store.askComment(
        $localize`:@@viewer.highlight.withComment.title:Highlight with comment`,
      );
      if (answer === null) return;
      comment = answer;
    }
    const added = await this.host.store.add({
      kind: "link",
      root: source.root,
      path: source.path,
      url: source.url,
      prefix: selected.prefix,
      suffix: selected.suffix,
      quote: selected.quote,
      comment,
    });
    // A failed write draws nothing; another note shown meanwhile is not this one.
    if (!added || run !== this.run) return;
    this.highlights = [...this.highlights, added];
    this.host.content().ownerDocument.getSelection()?.removeAllRanges();
    this.draw();
  }

  async editHighlightComment(): Promise<void> {
    const target = this.target();
    if (!target) return;
    const highlight = this.overlapping(target.selected);
    if (!highlight) this.refuse(LINK_HIGHLIGHT_MESSAGES.noHighlight);
    else await this.editComment(highlight);
  }

  private async editComment(highlight: Highlight): Promise<void> {
    const run = this.run;
    const comment = await this.host.store.askComment(
      $localize`:@@viewer.highlight.editComment.title:Edit highlight comment`,
      highlight.comment,
    );
    if (comment === null) return;
    const updated = await this.host.store.setComment(highlight.id, comment);
    if (!updated || run !== this.run) return;
    this.highlights = this.highlights.map((h) => (h.id === updated.id ? updated : h));
  }

  async removeHighlight(): Promise<void> {
    const target = this.target();
    if (!target) return;
    const highlight = this.overlapping(target.selected);
    if (!highlight) this.refuse(LINK_HIGHLIGHT_MESSAGES.noHighlight);
    else await this.removeOne(highlight);
  }

  private async removeOne(highlight: Highlight): Promise<void> {
    const run = this.run;
    const removed = await this.host.store.remove(highlight, (back) => {
      if (run !== this.run) return;
      this.highlights = [...this.highlights, back];
      this.draw();
    });
    // The marks go only after the file is gone.
    if (!removed || run !== this.run) return;
    this.highlights = this.highlights.filter((h) => h.id !== highlight.id);
    this.draw();
  }

  /** Writes or updates the note with the highlights of the link and opens it (#826). */
  async createNoteFromHighlights(): Promise<void> {
    if (!this.linkNote) {
      this.refuse(LINK_HIGHLIGHT_MESSAGES.notLinkNote);
      return;
    }
    const source = this.source;
    if (!source) {
      this.refuse(LINK_HIGHLIGHT_MESSAGES.outsideRoots);
      return;
    }
    await this.host.notes.createNote({ kind: "link", ...source });
  }

  /**
   * The context menu of a right click on `target`: the entries for the selection in the reader
   * text and for the highlight under the pointer (else the one the selection overlaps), as in a
   * book; null when there is neither, so the menu of the engine shows.
   */
  contextMenu(target: Element | null): HxMenuItem[] | null {
    if (!this.linkNote || !this.source) return null;
    const found = this.selection();
    const selected = typeof found === "string" ? null : found;
    const id = target?.closest<HTMLElement>(`mark.${HIGHLIGHT_MARK}`)?.dataset["highlightId"];
    const highlight =
      this.highlights.find((h) => h.id === id) ??
      (selected ? this.overlapping(selected) : null) ??
      null;
    if (!selected && !highlight) return null;
    const items: HxMenuItem[] = [];
    if (selected) {
      items.push(
        {
          label: $localize`:@@viewer.highlight.menu.highlight:Highlight`,
          command: () => void this.highlightSelection(false),
        },
        {
          label: $localize`:@@viewer.highlight.menu.withComment:Highlight with comment`,
          command: () => void this.highlightSelection(true),
        },
      );
    }
    if (highlight) {
      if (items.length > 0) items.push({ separator: true });
      items.push(
        {
          label:
            highlight.comment.trim().slice(0, 200) ||
            $localize`:@@viewer.highlight.menu.noComment:No comment`,
          disabled: true,
        },
        {
          label: $localize`:@@viewer.highlight.menu.editComment:Edit comment`,
          command: () => void this.editComment(highlight),
        },
        {
          label: $localize`:@@viewer.highlight.menu.remove:Remove highlight`,
          command: () => void this.removeOne(highlight),
        },
      );
    }
    return items;
  }
}
