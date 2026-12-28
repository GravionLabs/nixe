import { Injectable, signal } from "@angular/core";

import type { Highlight, HighlightKind, NewHighlight } from "../file/backend";
import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { matchHighlight, type HighlightSource } from "./highlight-source";

/** A message for the toast; `undo` is set when the toast offers Undo. */
export interface HighlightNotice {
  text: string;
  error: boolean;
  undo?: () => void;
}

/** The comment dialog that waits for the user; `resolve` gets the comment or null for Cancel. */
export interface CommentRequest {
  header: string;
  comment: string;
  resolve: (comment: string | null) => void;
}

/**
 * What the highlight commands act on: the reader of a book (#823), the reading view of a link
 * note (#827) or the viewer of a PDF tab (#829).
 */
export interface HighlightTarget {
  /** Highlights the selected passage; with `withComment` the comment dialog opens first. */
  highlightSelection(withComment: boolean): Promise<void>;
  /** Edits the comment of the highlight that the selection overlaps. */
  editHighlightComment(): Promise<void>;
  /** Removes the highlight that the selection overlaps. */
  removeHighlight(): Promise<void>;
  /** Writes or updates the note with the highlights of the source and opens it (#826). */
  createNoteFromHighlights(): Promise<void>;
}

/** The fields of a stored highlight that add it again (the Undo of a removal). */
export function toNewHighlight(h: Highlight): NewHighlight {
  return {
    kind: h.kind,
    root: h.root,
    path: h.path,
    cfi: h.cfi,
    url: h.url,
    page: h.page,
    prefix: h.prefix,
    suffix: h.suffix,
    quote: h.quote,
    comment: h.comment,
  };
}

/**
 * The highlights of the vault for every reader (#823): the store of `highlights.rs` with its
 * failures as messages, and the comment dialog. It knows no anchors: the EPUB reader passes a CFI, a
 * saved link or a PDF their own, and `matchHighlight` checks them (docs/highlights.md).
 */
@Injectable({ providedIn: "root" })
export class HighlightsService {
  /** The message the app shows next as a toast; it sets this back to null. */
  readonly notice = signal<HighlightNotice | null>(null);
  /** The comment dialog while it is open. */
  readonly commentRequest = signal<CommentRequest | null>(null);

  /** Shows a message, e.g. why a command did nothing. */
  inform(text: string): void {
    this.notice.set({ text, error: false });
  }

  private fail(text: (detail: string) => string, err: unknown): void {
    this.notice.set({ text: text(commandErrorMessage(err)), error: true });
  }

  /** Opens the comment dialog with `comment`; the comment, or null when it is cancelled. */
  askComment(header: string, comment = ""): Promise<string | null> {
    // A dialog that is still open is cancelled: only one waits.
    this.commentRequest()?.resolve(null);
    return new Promise((resolve) => {
      const request: CommentRequest = {
        header,
        comment,
        resolve: (value) => {
          if (this.commentRequest() === request) this.commentRequest.set(null);
          resolve(value);
        },
      };
      this.commentRequest.set(request);
    });
  }

  /**
   * The highlight of an id with the kind of its source (`epub`, `link` or `pdf`), so every reader
   * of a passage link (books, saved links, PDFs, search) resolves it here; null when no highlight
   * has the id. A failure is shown and gives null as well.
   */
  async resolve(id: string): Promise<{ kind: HighlightKind; highlight: Highlight } | null> {
    try {
      const highlight = await backend.getHighlight(id);
      return highlight ? { kind: highlight.kind, highlight } : null;
    } catch (err) {
      this.fail((d) => $localize`:@@highlights.error.load:Highlight not loaded: ${d}:detail:`, err);
      return null;
    }
  }

  /** The highlight `id` when it belongs to `source` (`matchHighlight`); else null and a message. */
  async resolveIn(id: string, source: HighlightSource): Promise<Highlight | null> {
    const found = await this.resolve(id);
    const { highlight, message } = matchHighlight(found?.highlight ?? null, source);
    if (message !== null) this.inform(message);
    return highlight;
  }

  /** The highlights of a source, oldest first; a failure is shown and gives none. */
  async list(root: string, path: string, url: string | null = null): Promise<Highlight[]> {
    try {
      return await backend.listHighlights(root, path, url);
    } catch (err) {
      this.fail(
        (d) => $localize`:@@highlights.error.list:Highlights not loaded: ${d}:detail:`,
        err,
      );
      return [];
    }
  }

  /** Stores a new highlight; null and a message when the write fails. */
  async add(highlight: NewHighlight): Promise<Highlight | null> {
    try {
      return await backend.addHighlight(highlight);
    } catch (err) {
      this.fail((d) => $localize`:@@highlights.error.save:Highlight not saved: ${d}:detail:`, err);
      return null;
    }
  }

  /** Replaces the comment of a highlight; null and a message when the write fails. */
  async setComment(id: string, comment: string): Promise<Highlight | null> {
    try {
      return await backend.setHighlightComment(id, comment);
    } catch (err) {
      this.fail(
        (d) => $localize`:@@highlights.error.saveComment:Comment not saved: ${d}:detail:`,
        err,
      );
      return null;
    }
  }

  /**
   * Deletes the file of a highlight; false and a message when that fails. The toast offers Undo,
   * which stores the highlight again (with a new id) and hands it to `restored`.
   */
  async remove(highlight: Highlight, restored: (back: Highlight) => void): Promise<boolean> {
    try {
      await backend.removeHighlight(highlight.id);
    } catch (err) {
      this.fail(
        (d) => $localize`:@@highlights.error.remove:Highlight not removed: ${d}:detail:`,
        err,
      );
      return false;
    }
    this.notice.set({
      text: $localize`:@@highlights.removed:Highlight removed`,
      error: false,
      undo: () =>
        void this.add(toNewHighlight(highlight)).then((back) => {
          if (back) restored(back);
        }),
    });
    return true;
  }
}
