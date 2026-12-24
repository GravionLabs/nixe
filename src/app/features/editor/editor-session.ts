/** The note an editor holds: its saver and its view of the disk. */
import { commandErrorMessage } from "../../core/i18n/command-error";
import { AutoSaver, ExternalChangeTracker, toCrlf } from "../../core/editor/editor-core";

/** The note being edited: its saver, its view of the disk and the folder a write may reach. */
export interface Session {
  path: string;
  /** The note had CRLF line endings; CodeMirror normalizes them, so they are restored on save. */
  crlf: boolean;
  saver: AutoSaver;
  tracker: ExternalChangeTracker;
  /** Why the last write failed; null after one that worked. */
  failure: string | null;
  /**
   * Decides about a disk text with the current state of the session: `reload` takes it, unsaved
   * text asks the user instead.
   */
  take(disk: string, reload: () => void): void;
}

/** What a session needs from the editor. */
export interface SessionHooks {
  /** Writes the note; with `expected` only while the disk still holds it. */
  write(path: string, text: string, expected?: string): Promise<void>;
  readDisk(path: string): Promise<string>;
  /** A write failed for another reason than a change on disk. */
  failed(error: unknown): void;
  unsaved(dirty: boolean): void;
  /** A save was refused because the disk holds `disk`, not the text the editor was made from. */
  refused(session: Session, disk: string): void;
}

/**
 * The session of the note at `path`, opened with `text`. Every save expects the text the editor
 * was built from, last wrote or took over, so it never writes over a change it has not seen (#1666).
 */
export function openSession(path: string, text: string, hooks: SessionHooks): Session {
  const session: Session = {
    path,
    crlf: text.includes("\r\n"),
    tracker: new ExternalChangeTracker(text),
    failure: null,
    take: (disk, reload) => {
      const change = session.tracker.classify(disk, session.saver.dirty);
      if (change === "reload") reload();
      else if (change === "conflict") hooks.refused(session, disk);
    },
    saver: new AutoSaver({
      write: (t, expected) => write(session, hooks, t, expected),
      onError: (e) => hooks.failed(e),
      onDirtyChange: (dirty) => hooks.unsaved(dirty),
      checked: {
        base: () => session.tracker.shared,
        readDisk: () => hooks.readDisk(path),
        changed: (disk) => hooks.refused(session, disk),
      },
    }),
  };
  return session;
}

async function write(
  session: Session,
  hooks: SessionHooks,
  text: string,
  expected?: string,
): Promise<void> {
  const out = session.crlf ? toCrlf(text) : text;
  session.tracker.willWrite(out);
  try {
    await hooks.write(session.path, out, expected);
    session.tracker.written(out);
    session.failure = null;
  } catch (error) {
    session.tracker.failed(out);
    session.failure = commandErrorMessage(error);
    throw error;
  }
}

/** A sibling of `path` for text that must not overwrite the note. */
export function unsavedCopyPath(path: string): string {
  return path.replace(
    /(\.[^./]+)?$/,
    ` (unsaved copy ${new Date().toISOString().replace(/[:.]/g, "-")}).md`,
  );
}

/** The notice of a link whose file does not exist. */
export function fileNotFound(path: string): string {
  return $localize`:@@editor.link.fileNotFound:File not found: ${path}:path:`;
}
