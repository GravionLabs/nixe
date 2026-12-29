// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { backend } from "../file/backend";
import type { Done, IndexStatus, TagRenamed } from "../file/backend";
import { IndexService } from "../index/index.service";
import { TabsService } from "../tabs/tabs.service";
import { VaultUndoService } from "../workspace/vault-undo.service";
import type { UndoNotice } from "../workspace/vault-undo.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { TagRenameService, describeTagRename } from "./tag-rename.service";
import { TagsService } from "./tags.service";

const AUTHOR = { name: "Ann", email: null };
const OPERATION = { id: "c1", kind: "tags", message: "tags: work -> job, 2 notes" };

const answer = (more: Partial<TagRenamed> = {}, operation = true): Done<TagRenamed> => ({
  value: { notes: 2, paths: ["a.md", "sub/b.md"], skipped: [], ...more },
  operation: operation ? OPERATION : null,
});

/** The steps as they happen. */
let order: string[];
let fake: FakeBackend;
const vaultRoot = signal<string | null>("/v");
const notice = signal<UndoNotice | null>(null);
const status = signal<Partial<IndexStatus>>({ state: "ready" });
const reloadTree = vi.fn();
const undo = vi.fn();
const follow = vi.fn();

/** An open note; `saves` says what its flush does. */
function openNote(path: string | null, saves: "ok" | "stays" | "throws" = "ok") {
  const unsaved = signal(true);
  const flush = async () => {
    order.push(`flush ${path}`);
    if (saves === "throws") throw new Error("disk full");
    unsaved.set(saves === "stays");
  };
  return {
    doc: { path: () => path },
    editor: { settling: Promise.resolve(), handle: { flush, dirty: () => unsaved() }, unsaved },
  };
}
let open: ReturnType<typeof openNote>[];

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

beforeEach(() => {
  order = [];
  open = [openNote("/v/a.md"), openNote("/v/sub/b.md")];
  vaultRoot.set("/v");
  notice.set(null);
  status.set({ state: "ready" });
  follow.mockReset();
  undo.mockReset().mockResolvedValue(OPERATION);
  reloadTree.mockReset().mockImplementation(async () => void order.push("tree"));
  fake = fakeBackend({
    renameTag: async () => {
      order.push("rename");
      return answer();
    },
    indexStart: async () => void order.push("index"),
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot, reloadTree } },
      {
        provide: TabsService,
        useValue: {
          allTabs: () => open,
          onExternalChange: async (path: string) => void order.push(`show ${path}`),
        },
      },
      { provide: IndexService, useValue: { status } },
      { provide: VaultUndoService, useValue: { author: () => AUTHOR, undo, notice } },
      {
        provide: TagsService,
        useValue: { follow, refresh: async () => void order.push("tags") },
      },
    ],
  });
});

afterEach(() => {
  fake.verify();
  vi.restoreAllMocks();
});

const rename = () => TestBed.inject(TagRenameService).rename("work", "job");
const SHOWN = ["tree", "show /v/a.md", "show /v/sub/b.md", "tags"];

describe("TagRenameService", () => {
  it("writes every open note, renames, then shows the new state", async () => {
    open.push(openNote(null));
    expect(await rename()).toBeNull();
    expect(order).toEqual(["flush /v/a.md", "flush /v/sub/b.md", "rename", ...SHOWN]);
    expect(backend.renameTag).toHaveBeenCalledWith("work", "job", AUTHOR);
    expect(follow).toHaveBeenCalledWith("work", "job");
    expect(notice()).toMatchObject({
      text: "Renamed the tag “work” to “job” in 2 notes.",
      undo: true,
      error: false,
    });
  });

  it.each(["stays", "throws"] as const)(
    "does not start when the text of a note in any tab %s unsaved",
    async (saves) => {
      open[1] = openNote("/v/sub/b.md", saves);
      expect(await rename()).toContain("“b.md” could not be saved");
      expect(backend.renameTag).not.toHaveBeenCalled();
      expect(notice()).toBeNull();
      expect(TestBed.inject(TagRenameService).busy()).toBe(false);
    },
  );

  it("does not start while a closed editor could not write its text", async () => {
    open[0]!.editor.handle = null as never;
    expect(await rename()).toContain("“a.md”");
    expect(backend.renameTag).not.toHaveBeenCalled();
  });

  it("gives back a refusal of the core and changes nothing", async () => {
    fake.answer({ renameTag: () => Promise.reject(new Error("no tag")) });
    expect(await rename()).toContain("no tag");
    expect(reloadTree).not.toHaveBeenCalled();
    expect(follow).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
  });

  it("runs one rename at a time", async () => {
    let finish!: (done: Done<TagRenamed>) => void;
    fake.answer({ renameTag: () => new Promise((resolve) => (finish = resolve)) });
    const service = TestBed.inject(TagRenameService);
    const first = service.rename("work", "job");
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect(service.busy()).toBe(true);
    expect(await service.rename("home", "house")).toBeNull();
    finish(answer());
    await first;
    expect(backend.renameTag).toHaveBeenCalledOnce();
    expect(service.busy()).toBe(false);
  });

  it("does not rename in a vault that was opened while the notes were written", async () => {
    open[1]!.editor.handle.flush = async () => {
      open[1]!.editor.unsaved.set(false);
      vaultRoot.set("/w");
    };
    expect(await rename()).toBeNull();
    expect(backend.renameTag).not.toHaveBeenCalled();
  });

  it.each([
    ["result", async () => answer()],
    ["refusal", () => Promise.reject(new Error("busy"))],
  ])("drops the %s when another vault was opened meanwhile", async (_, result) => {
    fake.answer({
      renameTag: () => {
        vaultRoot.set("/w");
        return result();
      },
    });
    expect(await rename()).toBeNull();
    expect(reloadTree).not.toHaveBeenCalled();
    expect(follow).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
  });

  it("says nothing in a vault that was opened while the view was brought up to date", async () => {
    reloadTree.mockImplementation(async () => vaultRoot.set("/w"));
    expect(await rename()).toBeNull();
    expect(order).not.toContain("show /v/a.md");
    expect(notice()).toBeNull();
  });

  it("still offers Undo when the file tree cannot be read again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    reloadTree.mockRejectedValue(new Error("gone"));
    expect(await rename()).toBeNull();
    expect(order).toContain("show /v/a.md");
    expect(notice()?.undo).toBe(true);
  });

  it("starts the index again when nothing watches the vault", async () => {
    status.set({ state: "ready", unwatched: "limit reached" });
    await rename();
    expect(order.slice(-1)).toEqual(["index"]);
  });

  it("Undo takes back this operation and shows the notes as they were", async () => {
    await rename();
    order = [];
    await notice()!.run!();
    expect(undo).toHaveBeenCalledWith("c1");
    expect(order).toEqual(SHOWN);
  });

  it("a refused Undo changes nothing in the view", async () => {
    undo.mockResolvedValue(null);
    await rename();
    order = [];
    await notice()!.run!();
    expect(order).toEqual([]);
  });

  it("offers no Undo without an operation", async () => {
    fake.answer({ renameTag: async () => answer({}, false) });
    await rename();
    expect(notice()).toMatchObject({ undo: false });
    expect(notice()!.run).toBeUndefined();
  });

  it("keeps the message with the skipped notes and leaves the view when nothing changed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const skipped = [{ path: "bin.md", reason: "cannot be read as text" }];
    fake.answer({ renameTag: async () => answer({ notes: 0, paths: [], skipped }, false) });
    await rename();
    expect(notice()).toMatchObject({ sticky: true, undo: false });
    expect(notice()!.text).toContain("1 note was skipped: bin.md");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cannot be read as text"));
    expect(follow).not.toHaveBeenCalled();
  });
});

describe("describeTagRename", () => {
  it("counts one note, and names every skipped one", () => {
    expect(describeTagRename("a", "b", { notes: 1, paths: ["n.md"], skipped: [] })).toBe(
      "Renamed the tag “a” to “b” in 1 note.",
    );
    const skipped = ["x.md", "y.md"].map((path) => ({ path, reason: "r" }));
    expect(describeTagRename("a", "b", { notes: 0, paths: [], skipped })).toBe(
      "Renamed the tag “a” to “b” in 0 notes. 2 notes were skipped: x.md, y.md",
    );
  });
});
