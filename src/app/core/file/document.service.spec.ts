import { Injector, runInInjectionContext } from "@angular/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DialogFake } from "../../../testing/dialog-fake";
import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { DialogService } from "../dialog/dialog.service";
import { backend } from "./backend";
import { DocumentService, MARKDOWN_FILTER, MAX_HISTORY } from "./document.service";

const dialog = new DialogFake();
const newDocumentService = (): DocumentService =>
  runInInjectionContext(
    Injector.create({ providers: [{ provide: DialogService, useValue: dialog }] }),
    () => new DocumentService(),
  );

let fake: FakeBackend;
let files: Map<string, string>;

/** The notes of the tests on a disk in memory. */
function disk(notes: Record<string, string>): void {
  fake = fakeBackend({
    findWikiRoot: async () => "/v",
    isUtf8File: async () => true,
    watchFile: async () => undefined,
  });
  files = fake.useFiles(notes);
}

afterEach(() => fake.verify());

describe("DocumentService writing", () => {
  beforeEach(() => disk({ "/v/a.md": "old" }));

  async function opened(): Promise<DocumentService> {
    const doc = newDocumentService();
    await doc.open("/v/a.md");
    return doc;
  }

  it("writes the note and keeps the saved text as content", async () => {
    const doc = await opened();
    await doc.write("/v/a.md", "new");
    expect(backend.writeTextFile).toHaveBeenCalledWith("/v/a.md", "new");
    expect(doc.content()).toBe("new");
  });

  it("writes only while the disk holds the expected text when one is given", async () => {
    const doc = await opened();
    await doc.write("/v/a.md", "new", "old");
    expect(backend.replaceTextFile).toHaveBeenCalledWith("/v/a.md", "old", "new");
    expect(backend.writeTextFile).not.toHaveBeenCalled();
    expect(doc.content()).toBe("new");
  });

  it("leaves the content alone when another note is open by now", async () => {
    const doc = await opened();
    await doc.write("/v/other.md", "other");
    expect(doc.content()).toBe("old");
  });

  it("does not touch the content when the write fails", async () => {
    const doc = await opened();
    fake.answer({ writeTextFile: () => Promise.reject("denied") });
    await expect(doc.write("/v/a.md", "new")).rejects.toBe("denied");
    expect(doc.content()).toBe("old");
  });

  it("writes over the read text and keeps the written text as content", async () => {
    const doc = await opened();
    await doc.writeOver("/v/a.md", "old", "new");
    expect(backend.replaceTextFile).toHaveBeenCalledWith("/v/a.md", "old", "new");
    expect(doc.content()).toBe("new");
  });

  it("writes nothing over a note that changed on disk and shows the text on disk", async () => {
    const doc = await opened();
    files.set("/v/a.md", "from elsewhere");
    await expect(doc.writeOver("/v/a.md", "old", "new")).rejects.toThrow(
      "The note changed on disk, so the change was not written.",
    );
    expect(files.get("/v/a.md")).toBe("from elsewhere");
    expect(doc.content()).toBe("from elsewhere");
  });

  it("hands the text on disk to an open editor when the write over it is refused", async () => {
    const doc = await opened();
    const hook = vi.fn();
    doc.editorHook = hook;
    files.set("/v/a.md", "from elsewhere");
    await expect(doc.writeOver("/v/a.md", "old", "new")).rejects.toThrow(
      "The note changed on disk",
    );
    expect(hook).toHaveBeenCalledWith("/v/a.md", "from elsewhere");
  });

  it("passes on the error of a write that failed for another reason", async () => {
    const doc = await opened();
    fake.answer({ replaceTextFile: () => Promise.reject("denied") });
    await expect(doc.writeOver("/v/a.md", "old", "new")).rejects.toBe("denied");
    expect(doc.content()).toBe("old");
  });

  it("hands external changes to the editor instead of the content", async () => {
    const doc = await opened();
    const hook = vi.fn();
    doc.editorHook = hook;
    files.set("/v/a.md", "from disk");
    await doc.onExternalChange("/v/a.md");
    expect(hook).toHaveBeenCalledWith("/v/a.md", "from disk");
    expect(doc.content()).toBe("old");
  });

  it("applies external changes to the content without an editor", async () => {
    const doc = await opened();
    files.set("/v/a.md", "from disk");
    await doc.onExternalChange("/v/a.md");
    expect(doc.content()).toBe("from disk");
  });

  describe("missing file", () => {
    /** The read fails; `exists` says whether the file is at its path all the same. */
    function gone(exists: boolean): void {
      if (!exists) files.delete("/v/a.md");
      else fake.answer({ readTextFile: () => Promise.reject("no such file") });
    }

    it("marks the note missing when the file is gone", async () => {
      const doc = await opened();
      gone(false);
      await doc.onExternalChange("/v/a.md");
      expect(doc.missing()).toBe(true);
      expect(doc.content()).toBe("old");
    });

    it("does not mark it missing while the file is only being replaced", async () => {
      const doc = await opened();
      gone(true);
      await doc.onExternalChange("/v/a.md");
      expect(doc.missing()).toBe(false);
    });

    it("clears the state when the file returns", async () => {
      const doc = await opened();
      gone(false);
      await doc.onExternalChange("/v/a.md");
      files.set("/v/a.md", "back");
      await doc.onExternalChange("/v/a.md");
      expect(doc.missing()).toBe(false);
      expect(doc.content()).toBe("back");
    });

    it("clears the state when another note is opened or the note is closed", async () => {
      const doc = await opened();
      gone(false);
      await doc.onExternalChange("/v/a.md");
      doc.close();
      expect(doc.missing()).toBe(false);
    });
  });
});

describe("DocumentService open dialog", () => {
  beforeEach(() => disk({ "/v/a.md": "text" }));

  it("opens the chosen Markdown file, nothing on cancel", async () => {
    const doc = newDocumentService();
    dialog.path = null;
    await doc.openWithDialog();
    expect(doc.path()).toBeNull();

    dialog.path = "/v/a.md";
    await doc.openWithDialog();
    expect(doc.path()).toBe("/v/a.md");
    expect(dialog.opened.at(-1)).toEqual({
      multiple: false,
      directory: false,
      filters: [MARKDOWN_FILTER],
    });
  });
});

describe("DocumentService history", () => {
  let line: number | null;
  beforeEach(() =>
    disk(
      Object.fromEntries([..."abcd", "d/x", "dx", "d/y", "new"].map((n) => [`/v/${n}.md`, "text"])),
    ),
  );

  async function doc(): Promise<DocumentService> {
    line = 1;
    const d = newDocumentService();
    d.positionHook = () => line;
    await d.open("/v/a.md");
    return d;
  }
  const paths = (d: DocumentService) => d.historyState().history.map((e) => e.path);

  it("relocate moves the note and its history entries with a renamed folder, without a read (#1595)", async () => {
    const d = await doc();
    line = 7;
    await d.open("/v/d/x.md");
    await d.open("/v/dx.md");
    await d.open("/v/d/y.md");
    d.missing.set(true);
    vi.mocked(backend.readTextFile).mockClear();

    // The core renamed the folder.
    files.set("/v/e/x.md", "text");
    expect(d.relocate("/v/d", "/v/e")).toBe(true);

    expect(d.path()).toBe("/v/e/y.md");
    expect(d.missing()).toBe(false);
    // A sibling whose name only starts like the folder stays; positions stay too.
    expect(d.historyState().history).toEqual([
      { path: "/v/a.md", line: 7, anchor: null },
      { path: "/v/e/x.md", line: 7, anchor: null },
      { path: "/v/dx.md", line: 7, anchor: null },
      { path: "/v/e/y.md", line: 7, anchor: null },
    ]);
    expect(backend.readTextFile).not.toHaveBeenCalled();
    // Back reaches the moved note at its new path.
    await d.back();
    await d.back();
    expect(d.path()).toBe("/v/e/x.md");
  });

  it("relocate of another note changes only the history and says so", async () => {
    const d = await doc();
    await d.open("/v/b.md");
    expect(d.relocate("/v/a.md", "/v/c.md")).toBe(false);
    expect(d.path()).toBe("/v/b.md");
    expect(paths(d)).toEqual(["/v/c.md", "/v/b.md"]);
    expect(d.relocate("/v/none.md", "/v/z.md")).toBe(false);
    expect(paths(d)).toEqual(["/v/c.md", "/v/b.md"]);
  });

  it("stores the position of the note that is left and returns to it", async () => {
    const d = await doc();
    line = 12;
    await d.open("/v/b.md", { anchor: "Intro" });
    line = null;
    expect(d.historyState().history).toEqual([
      { path: "/v/a.md", line: 12, anchor: null },
      { path: "/v/b.md", line: null, anchor: "Intro" },
    ]);
    line = 3;
    await d.back();
    expect(d.path()).toBe("/v/a.md");
    expect(d.pendingLine()).toBe(12);
    expect(d.canGoForward()).toBe(true);
    await d.forward();
    expect(d.path()).toBe("/v/b.md");
    expect(d.pendingLine()).toBe(3);
  });

  it("a jump within the note is an entry; back scrolls without reading the note again", async () => {
    const d = await doc();
    line = 40;
    expect(
      d.jump({ anchor: "Unit A" }, () => {
        line = 90;
        return true;
      }),
    ).toBe(true);
    expect(d.canGoBack()).toBe(true);
    vi.mocked(backend.readTextFile).mockClear();
    line = 95;
    await d.back();
    expect(backend.readTextFile).not.toHaveBeenCalled();
    expect(d.pendingLine()).toBe(40);
    expect(d.canGoBack()).toBe(false);
    expect(d.canGoForward()).toBe(true);
    await d.forward();
    expect(d.pendingLine()).toBe(95);
  });

  it("a jump that does not scroll adds no entry", async () => {
    const d = await doc();
    expect(d.jump({ anchor: "Missing" }, () => false)).toBe(false);
    expect(d.canGoBack()).toBe(false);
  });

  it("adds no entry for the position the reader stands at", async () => {
    const d = await doc();
    await d.open("/v/a.md");
    line = 7;
    d.jump({ line: 7 }, () => true);
    expect(d.canGoBack()).toBe(false);
    d.jump({ anchor: "X" }, () => {
      line = 20;
      return true;
    });
    d.jump({ anchor: "X" }, () => true);
    expect(paths(d)).toEqual(["/v/a.md", "/v/a.md"]);
  });

  it("a second click on the same heading link adds an entry once the reader has scrolled away", async () => {
    const d = await doc();
    line = 40;
    d.jump({ anchor: "X" }, () => {
      line = 60; // landed on the heading
      return true;
    });
    expect(d.historyState().history).toHaveLength(2);
    d.jump({ anchor: "X" }, () => true);
    expect(d.historyState().history).toHaveLength(2);
    line = 90;
    d.jump({ anchor: "X" }, () => true);
    expect(d.historyState().history).toHaveLength(3);
  });

  it("drops the forward entries on a new jump", async () => {
    const d = await doc();
    await d.open("/v/b.md");
    await d.open("/v/c.md");
    await d.back();
    await d.back();
    await d.open("/v/d.md");
    expect(paths(d)).toEqual(["/v/a.md", "/v/d.md"]);
    expect(d.canGoForward()).toBe(false);
  });

  it("reads a list of paths (old format) as entries without a position", async () => {
    const d = await doc();
    d.restoreHistory(["/v/a.md", "/v/b.md"], 1);
    expect(d.historyState().history[0]).toEqual({ path: "/v/a.md", line: null, anchor: null });
    expect(d.canGoBack()).toBe(true);
  });

  it("bounds the list", async () => {
    const d = await doc();
    d.restoreHistory(
      Array.from({ length: 250 }, (_, i) => ({ path: `/v/${i}.md`, line: null, anchor: null })),
      249,
    );
    expect(d.historyState().history).toHaveLength(MAX_HISTORY);
    expect(d.historyState().index).toBe(MAX_HISTORY - 1);
    await d.open("/v/new.md");
    expect(d.historyState().history).toHaveLength(MAX_HISTORY);
  });
});
