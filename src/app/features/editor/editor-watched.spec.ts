// @vitest-environment jsdom
// A watcher change that reaches the editor of a tab before its note is open in it (#1594): the
// editor is built from the content, so the content takes the disk text and typing starts from it.
import "@angular/compiler";
import { signal } from "@angular/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));

import { backend } from "../../core/file/backend";
import { EditorComponent } from "./editor.component";
import { openSession, type Session } from "./editor-session";

/** The members of the editor that `onWatched` reads, and the method itself. */
interface Watching {
  session: unknown;
  doc: { path: () => string; content: ReturnType<typeof signal<string>> };
  onExternal?: (path: string, disk: string) => void;
  onWatched(path: string, disk: string): void;
}

/** A stand-in `this` of an editor whose tab shows `/v/a.md` with the text `old`. */
function editor(session: unknown): Watching {
  const self = Object.create(EditorComponent.prototype) as Watching;
  return Object.assign(self, { session, doc: { path: () => "/v/a.md", content: signal("old") } });
}

describe("a watcher change while the editor opens its note", () => {
  it("becomes the content the editor is built from", () => {
    const self = editor(null);
    self.onWatched("/v/a.md", "new on disk");
    expect(self.doc.content()).toBe("new on disk");
  });

  it("leaves the content alone for another note", () => {
    const self = editor(null);
    self.onWatched("/v/other.md", "other");
    expect(self.doc.content()).toBe("old");
  });

  it("goes to the open session, not to the content, once the note is open", () => {
    const self = editor({ path: "/v/a.md", saver: { busy: null } });
    self.onExternal = vi.fn();
    self.onWatched("/v/a.md", "new on disk");
    expect(self.onExternal).toHaveBeenCalledWith("/v/a.md", "new on disk");
    expect(self.doc.content()).toBe("old");
  });
});

/** The members of the editor that a reload reads and writes. */
interface Reloading {
  session: Session | null;
  conflict: ReturnType<typeof signal<string | null>>;
  onExternal(path: string, disk: string): void;
  onRefused(session: Session, disk: string): void;
}

/**
 * An editor of `/v/a.md` built from `old`, over a disk another program has set to `new on disk`.
 * The UTF-8 check of the reload answers only on `answer()`.
 */
function reloading() {
  const disk = { text: "new on disk" };
  let text = "old";
  let answer!: () => void;
  vi.spyOn(backend, "isUtf8File").mockReturnValue(
    new Promise<boolean>((resolve) => (answer = () => resolve(true))),
  );
  const self = Object.create(EditorComponent.prototype) as Reloading;
  const session = openSession("/v/a.md", text, {
    write: async (_path, next, expected) => {
      if (expected !== disk.text) throw new Error("the note changed on disk");
      disk.text = next;
    },
    readDisk: async () => disk.text,
    failed: vi.fn(),
    unsaved: () => undefined,
    refused: (s, now) => self.onRefused(s, now),
  });
  const view = {
    state: {
      doc: {
        get length() {
          return text.length;
        },
      },
    },
    dispatch: (tr: { changes: { insert: string } }) => {
      text = tr.changes.insert;
    },
  };
  Object.assign(self, {
    session,
    view,
    conflict: signal<string | null>(null),
    doc: { path: () => "/v/a.md", content: signal("old"), missing: () => false },
  });
  /** What the update listener of the editor does with typing. */
  const type = (next: string) => {
    text = next;
    session.saver.change(next);
  };
  const reload = async () => {
    answer();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { self, session, disk, type, reload, text: () => text };
}

describe("a reload that waits for the UTF-8 check", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows the conflict bar instead of overwriting when the user typed meanwhile", async () => {
    const e = reloading();
    e.self.onExternal("/v/a.md", "new on disk");
    e.type("old typed");
    await e.reload();
    await e.session.saver.flush();
    expect(e.disk.text).toBe("new on disk");
    expect(e.self.conflict()).toBe("new on disk");
    expect(e.text()).toBe("old typed");
    expect(e.session.saver.pendingText).toBe("old typed");
  });

  it("does so too while the save of that typing is running", async () => {
    const e = reloading();
    e.self.onExternal("/v/a.md", "new on disk");
    e.type("old typed");
    void e.session.saver.flush();
    await e.reload();
    expect(e.disk.text).toBe("new on disk");
    expect(e.self.conflict()).toBe("new on disk");
    expect(e.text()).toBe("old typed");
  });

  it("takes the disk text without a conflict bar when nothing was typed", async () => {
    const e = reloading();
    e.self.onExternal("/v/a.md", "new on disk");
    await e.reload();
    expect(e.text()).toBe("new on disk");
    expect(e.session.tracker.shared).toBe("new on disk");
    expect(e.self.conflict()).toBeNull();
  });

  it("changes neither note after a tab switch", async () => {
    const e = reloading();
    e.self.onExternal("/v/a.md", "new on disk");
    const other = { ...e.session, path: "/v/b.md" };
    e.self.session = other;
    await e.reload();
    expect(e.text()).toBe("old");
    expect(e.session.tracker.shared).toBe("old");
    expect(e.self.conflict()).toBeNull();
    expect(e.disk.text).toBe("new on disk");
  });
});
