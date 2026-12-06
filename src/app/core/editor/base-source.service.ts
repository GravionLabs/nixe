import { Injectable, inject, signal } from "@angular/core";

import { backend } from "../file/backend";
import { toSlashes } from "../markdown/paths";
import { DocumentService } from "../file/document.service";
import { AutoSaver, ExternalChangeTracker, toCrlf } from "./editor-core";
import { EditorService } from "./editor.service";
import { commandErrorMessage } from "../i18n/command-error";

/** The `.base` file whose YAML is open in the source mode of a base tab. */
interface Session {
  path: string;
  /** The file had CRLF line endings; the editor works with LF, so they are restored on save. */
  crlf: boolean;
  saver: AutoSaver;
  tracker: ExternalChangeTracker;
  /** What the file held after the last read or write: a write replaces only this text. */
  disk: string;
}

/**
 * The source mode of a base tab (#668): the YAML of its `.base` file in an editor, saved like a
 * note. The text lives with the tab, so switching the mode or the tab loses nothing; typed text is
 * written after a pause, on Mod+S, on blur and when the tab or the window closes. A write replaces
 * only the text the file held when it was read, so a change on disk is never overwritten: it shows
 * as a conflict (reload or keep mine). The YAML is written as typed, also when it is not valid.
 */
@Injectable()
export class BaseSourceService {
  /** The tab marks unsaved edits through it, as for a note. */
  private readonly editor = inject(EditorService);
  private readonly doc = inject(DocumentService);

  /** The tab shows the YAML instead of the view. */
  readonly editing = signal(false);
  /** The YAML in the editor, with unsaved edits; null while no file is open. */
  readonly text = signal<string | null>(null);
  /** The text on disk that differs from the unsaved edits; null without a conflict. */
  readonly conflict = signal<string | null>(null);
  /** Why the last write or read failed; null after one that worked. */
  readonly failure = signal<string | null>(null);
  /** Counts the writes, so the view reads the file again after one. */
  readonly saved = signal(0);
  /** Counts the requests for a new note (#1019); the base view of the tab creates it. */
  readonly newNoteRequests = signal(0);

  /** Asks the base view of the tab to create a note that matches its filters. */
  requestNewNote(): void {
    this.newNoteRequests.update((n) => n + 1);
  }

  /** Counts the requests to show or hide the filter bar (#1017); the base view of the tab toggles it. */
  readonly filterToggleRequests = signal(0);

  /** Asks the base view of the tab to show or hide its filter bar. */
  requestFilterToggle(): void {
    this.filterToggleRequests.update((n) => n + 1);
  }

  private session: Session | null = null;

  /** The path of the file that is open, or null. */
  path(): string | null {
    return this.session?.path ?? null;
  }

  /** True while typed text is not written (also while a conflict holds it). */
  dirty(): boolean {
    return this.session?.saver.dirty ?? false;
  }

  /** The open file moved (renamed, or its folder did): later reads and writes use `path`. */
  relocate(path: string): void {
    if (this.session) this.session.path = toSlashes(path);
  }

  /**
   * Switches to the YAML of `path`; the file is read when it is not the open one. Rejects, and
   * stays in the view, when it cannot be read or is not valid UTF-8.
   */
  async showSource(path: string): Promise<void> {
    path = toSlashes(path);
    if (this.session?.path !== path) await this.open(path);
    this.editing.set(true);
  }

  /** Back to the view; the typed text is written first and stays in the tab when that fails. */
  async showView(): Promise<void> {
    await this.flush();
    this.editing.set(false);
  }

  /** The toggle of the base tab of `path`: between the view and the YAML. */
  toggle(path: string): Promise<void> {
    return this.editing() ? this.showView() : this.showSource(path);
  }

  private async open(path: string): Promise<void> {
    // What became of the edits of the file before stays in the tab; its message names that file.
    const settled = await this.settle();
    if (settled !== null) this.failure.set(settled);
    if (!(await backend.isUtf8File(path)))
      throw new Error(
        $localize`:@@editor.base.notUtf8:This base is not valid UTF-8; editing it would damage it.`,
      );
    const text = await backend.readTextFile(path);
    const session: Session = {
      path,
      crlf: text.includes("\r\n"),
      tracker: new ExternalChangeTracker(text),
      disk: text,
      saver: new AutoSaver({
        write: (t) => this.write(session, t),
        onError: (e) => this.report(session, e),
        onDirtyChange: (dirty) => {
          if (this.session === session) this.editor.unsaved.set(dirty);
        },
      }),
    };
    this.session = session;
    this.conflict.set(null);
    this.failure.set(settled);
    this.editor.unsaved.set(false);
    this.text.set(text.replace(/\r\n/g, "\n"));
  }

  /** The editor's text changed: it is written after a pause. */
  change(text: string): void {
    const session = this.session;
    if (!session || text === this.text()) return;
    this.text.set(text);
    session.saver.change(text);
  }

  /** Writes the typed text at once (Mod+S, blur, leaving the mode). */
  flush(): Promise<void> {
    return this.session?.saver.flush() ?? Promise.resolve();
  }

  /**
   * Before the tab or the window closes: writes what is typed. While a conflict is open the file
   * must not be overwritten, so the text goes to a copy next to it. Resolves to what the user must
   * be told (a failed write, the path of the copy), which the caller shows where it outlives the
   * tab; null when everything was written.
   */
  async settle(): Promise<string | null> {
    const session = this.session;
    if (!session) return null;
    // A write that is under way may end in a conflict: decide after it. While a conflict holds the
    // saver this only waits; else it writes what is typed.
    await session.saver.flush();
    const pending = session.saver.pendingText;
    if (pending === null) return null;
    const disk = this.conflict();
    if (disk === null)
      return $localize`:@@editor.base.editsNotSavedWhy:Your edits of ${session.path}:path: could not be saved: ${this.failure() ?? $localize`:@@editor.base.unknownError:unknown error`}:reason:`;
    const copy = unsavedCopyPath(session.path);
    try {
      await backend.writeTextFile(copy, session.crlf ? toCrlf(pending) : pending);
      const message = $localize`:@@editor.base.changedSavedCopy:${session.path}:path: changed on disk; your edits were saved to ${copy}:copy:`;
      // The copy holds the edits: the tab takes the disk as on Reload, and the message stays.
      session.saver.discard();
      session.tracker.accept(disk);
      session.disk = disk;
      session.saver.hold(false);
      if (this.session === session) {
        this.conflict.set(null);
        this.failure.set(message);
        this.text.set(disk.replace(/\r\n/g, "\n"));
      }
      return message;
    } catch (error) {
      return this.report(
        session,
        error,
        (reason) =>
          $localize`:@@editor.base.editsNotSaved:Your edits of ${session.path}:path: could not be saved: ${reason}:reason:`,
      );
    }
  }

  /** Something in the vault changed: the file is read again and compared with the editor. */
  async checkDisk(): Promise<void> {
    const session = this.session;
    if (!session) return;
    let disk: string;
    try {
      disk = await backend.readTextFile(session.path);
    } catch {
      // Gone or being replaced: the text stays in the editor and the next write reports it.
      return;
    }
    if (this.session !== session) return;
    this.external(session, disk);
  }

  /** Takes the version on disk and drops the unsaved edits. */
  reload(): void {
    const session = this.session;
    const disk = this.conflict();
    if (!session || disk === null) return;
    session.saver.discard();
    session.tracker.accept(disk);
    session.disk = disk;
    this.conflict.set(null);
    this.failure.set(null);
    session.saver.hold(false);
    this.text.set(disk.replace(/\r\n/g, "\n"));
  }

  /** Keeps the typed text and writes it over the version on disk. */
  keepMine(): Promise<void> {
    const session = this.session;
    const disk = this.conflict();
    if (!session || disk === null) return Promise.resolve();
    session.tracker.accept(disk);
    session.disk = disk;
    this.conflict.set(null);
    session.saver.hold(false);
    return session.saver.flush();
  }

  private external(session: Session, disk: string): void {
    switch (session.tracker.classify(disk, session.saver.dirty)) {
      case "ignore":
        return;
      case "reload":
        session.tracker.accept(disk);
        session.disk = disk;
        this.text.set(disk.replace(/\r\n/g, "\n"));
        return;
      case "conflict":
        session.saver.hold(true);
        this.conflict.set(disk);
    }
  }

  /** Writes only while the file still holds what was read or written last. */
  private async write(session: Session, text: string): Promise<void> {
    const out = session.crlf ? toCrlf(text) : text;
    session.tracker.willWrite(out);
    try {
      await backend.replaceTextFile(session.path, session.disk, out);
    } catch (error) {
      session.tracker.failed(out);
      // A change on disk is not overwritten: it is offered as a conflict instead.
      const disk = await backend.readTextFile(session.path).catch(() => null);
      if (disk !== null && disk !== session.disk && this.session === session) {
        session.saver.hold(true);
        this.conflict.set(disk);
      }
      throw error;
    }
    session.tracker.written(out);
    session.disk = out;
    this.doc.saved(session.path);
    if (this.session !== session) return;
    this.failure.set(null);
    this.saved.update((n) => n + 1);
  }

  /** A failed write is shown in the tab and logged; the text stays in the editor. */
  private report(
    session: Session,
    error: unknown,
    wording: (reason: string) => string = (reason) =>
      $localize`:@@editor.base.savingFailed:Saving failed: ${reason}:reason:`,
  ): string {
    const message = wording(commandErrorMessage(error));
    console.error(`${session.path}: ${message}`);
    if (this.session === session) this.failure.set(message);
    return message;
  }
}

/** A file next to the base that takes the edits which could not be written to it. */
function unsavedCopyPath(path: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.replace(/(\.base)?$/i, ` (unsaved copy ${stamp}).base`);
}
