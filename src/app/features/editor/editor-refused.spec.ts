// @vitest-environment jsdom
// The autosave of an editor built from a stale text (#1666): the core refuses the write, the
// conflict bar shows, "Keep mine" writes over the disk text the bar showed, and leaving the note
// saves the typing to a copy instead of overwriting the note.
import "@angular/compiler";
import { signal } from "@angular/core";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));

import { backend } from "../../core/file/backend";
import { EditorComponent } from "./editor.component";
import { openSession, type Session } from "./editor-session";

const PATH = "/v/x.md";

/** The members of the editor that the refusal reads, and the methods under test. */
interface Refusing {
  session: Session;
  conflict: ReturnType<typeof signal<string | null>>;
  doc: { missing: () => boolean };
  failed: { emit: (message: string) => void };
  onRefused(session: Session, disk: string): void;
  keepMine(): void;
  settle(): Promise<void>;
}

/**
 * An editor of `/v/x.md` built from `built` over a disk that holds `disk`; like the core, a write
 * with an expected text other than the disk text is refused.
 */
function editor(built: string, disk: { text: string }) {
  const self = Object.create(EditorComponent.prototype) as Refusing;
  const writes: Array<{ text: string; expected?: string }> = [];
  const failed = vi.fn();
  const session = openSession(PATH, built, {
    write: async (_path, text, expected) => {
      writes.push({ text, expected });
      if (expected !== disk.text) throw new Error("the note changed on disk");
      disk.text = text;
    },
    readDisk: async () => disk.text,
    failed,
    unsaved: () => undefined,
    refused: (s, text) => self.onRefused(s, text),
  });
  Object.assign(self, {
    session,
    conflict: signal<string | null>(null),
    doc: { missing: () => false },
    failed: { emit: vi.fn() },
  });
  return { self, writes, failed };
}

describe("a save of an editor built from a stale text", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is refused and shows the conflict bar with the disk text", async () => {
    const disk = { text: "[[Z]]" };
    const { self, failed } = editor("[[Y]]", disk);
    self.session.saver.change("[[Y]] typed");
    await self.session.saver.flush();
    expect(disk.text).toBe("[[Z]]");
    expect(self.conflict()).toBe("[[Z]]");
    expect(self.session.saver.pendingText).toBe("[[Y]] typed");
    expect(failed).not.toHaveBeenCalled();
  });

  it("expects the disk text of a CRLF note with its line endings", async () => {
    const disk = { text: "a\r\nb" };
    const { self, writes } = editor("a\r\nb", disk);
    self.session.saver.change("a\nb c");
    await self.session.saver.flush();
    expect(writes).toEqual([{ text: "a\r\nb c", expected: "a\r\nb" }]);
    expect(disk.text).toBe("a\r\nb c");
  });

  it("holds the typing that follows until the user chooses", async () => {
    const disk = { text: "[[Z]]" };
    const { self, writes } = editor("[[Y]]", disk);
    self.session.saver.change("[[Y]] a");
    await self.session.saver.flush();
    self.session.saver.change("[[Y]] ab");
    await self.session.saver.flush();
    expect(writes).toHaveLength(1);
    expect(disk.text).toBe("[[Z]]");
  });

  it("Keep mine writes over the disk text the bar showed", async () => {
    const disk = { text: "[[Z]]" };
    const { self, writes } = editor("[[Y]]", disk);
    self.session.saver.change("[[Y]] typed");
    await self.session.saver.flush();
    self.keepMine();
    await self.session.saver.flush();
    expect(writes.at(-1)).toEqual({ text: "[[Y]] typed", expected: "[[Z]]" });
    expect(disk.text).toBe("[[Y]] typed");
    expect(self.conflict()).toBeNull();
  });

  it("Keep mine is refused again when the disk changed once more", async () => {
    const disk = { text: "[[Z]]" };
    const { self } = editor("[[Y]]", disk);
    self.session.saver.change("[[Y]] typed");
    await self.session.saver.flush();
    disk.text = "pulled";
    self.keepMine();
    await self.session.saver.flush();
    expect(disk.text).toBe("pulled");
    expect(self.conflict()).toBe("pulled");
  });

  it("goes to a copy, not over the note, when the note is left", async () => {
    const disk = { text: "[[Z]]" };
    const { self } = editor("[[Y]]", disk);
    const copy = vi.spyOn(backend, "writeTextFile").mockResolvedValue(undefined);
    self.session.saver.change("[[Y]] typed");
    await self.settle();
    expect(disk.text).toBe("[[Z]]");
    expect(copy).toHaveBeenCalledWith(expect.not.stringMatching(/^\/v\/x\.md$/), "[[Y]] typed");
    expect(self.session.saver.dirty).toBe(false);
  });

  it("is written when the disk still holds the text the editor was built from", async () => {
    const disk = { text: "[[Y]]" };
    const { self, writes } = editor("[[Y]]", disk);
    self.session.saver.change("[[Y]] typed");
    await self.settle();
    expect(writes).toEqual([{ text: "[[Y]] typed", expected: "[[Y]]" }]);
    expect(disk.text).toBe("[[Y]] typed");
    expect(self.conflict()).toBeNull();
  });
});
