// @vitest-environment jsdom
// A watcher change that reaches the editor of a tab before its note is open in it (#1594): the
// editor is built from the content, so the content takes the disk text and typing starts from it.
import "@angular/compiler";
import { signal } from "@angular/core";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));

import { EditorComponent } from "./editor.component";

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
