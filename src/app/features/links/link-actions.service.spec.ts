// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(), revealItemInDir: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { ask, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

import { PaletteService } from "../../core/commands/palette.service";
import { DocumentService } from "../../core/file/document.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultUndoService } from "../../core/workspace/vault-undo.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LinkActionsService } from "./link-actions.service";
import { linkCommands } from "./link.commands";

const NOTE = `---
type: link
url: https://example.com/a
title: Old
tags: []
status: unread
archive:
  - .archive/Old.html
---
`;

describe("LinkActionsService", () => {
  let files: Map<string, string>;
  let target: string;
  const path = signal<string | null>(null);
  const content = signal("");
  const vaultRoot = signal<string | null>("/v");
  const tabs = { notice: signal<string | null>(null), tabsOf: vi.fn().mockReturnValue([]) };
  const ops = {
    trashRestorable: vi.fn(),
    restore: vi.fn(),
    relocate: vi.fn(),
    moveLinks: vi.fn(),
    trashLinks: vi.fn(),
    restoreLinks: vi.fn(),
  };
  const undo = {
    notice: signal<{ text: string; undo: boolean; run?: () => unknown } | null>(null),
  };
  const palette = { choose: vi.fn() };
  const calls = (command: string) =>
    vi
      .mocked(invoke)
      .mock.calls.filter(([c]) => c === command)
      .map(([, args]) => args);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    files = new Map([["/v/Links/Old.md", NOTE]]);
    target = "Links/Old.md";
    path.set(null);
    content.set("");
    vaultRoot.set("/v");
    tabs.notice.set(null);
    undo.notice.set(null);
    ops.trashRestorable.mockResolvedValue("/v/.trash/Old.md");
    ops.restore.mockResolvedValue(undefined);
    ops.relocate.mockImplementation(
      async (from: string, to: string, before: () => Promise<void>) => {
        await before();
        files.set(to, files.get(from)!);
        files.delete(from);
        return true;
      },
    );
    vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "read_text_file") return files.get(a["path"]!);
      if (command === "replace_text_file") files.set(a["path"]!, a["content"]!);
      if (command === "link_target") return target;
      if (command === "move_link_archive") return { files: [".archive/New.html"], failed: [] };
      if (command === "trash_link_archive") {
        return { trashed: [{ file: ".archive/Old.html", name: "Old 2.html" }], failed: [] };
      }
      if (command === "restore_link_archive") return [];
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DocumentService, useValue: { path, content } },
        { provide: TabsService, useValue: tabs },
        { provide: VaultOpsService, useValue: ops },
        { provide: VaultUndoService, useValue: undo },
        { provide: PaletteService, useValue: palette },
        { provide: FolderRolesService, useValue: { roles: signal([]) } },
        { provide: WorkspaceService, useValue: { vaultRoot } },
      ],
    });
  });

  const service = () => TestBed.inject(LinkActionsService);
  const link = async () => (await service().read("Links/Old.md")).link;

  it("writes the changes of an edit that keeps the place of the note", async () => {
    await expect(service().save("Links/Old.md", { url: "https://b.org" }, "Links")).resolves.toBe(
      true,
    );
    expect(files.get("/v/Links/Old.md")).toContain("url: https://b.org\n");
    expect(calls("link_target")).toEqual([
      {
        from: "Links/Old.md",
        folder: "Links",
        title: null,
        url: "https://b.org",
        archive: [".archive/Old.html"],
      },
    ]);
    expect(ops.relocate).not.toHaveBeenCalled();
  });

  it("renames the note for a new title and takes the archive along", async () => {
    target = "Links/New.md";
    await service().save("Links/Old.md", { title: "New" }, "Links");
    expect(ops.relocate).toHaveBeenCalledWith(
      "/v/Links/Old.md",
      "/v/Links/New.md",
      expect.any(Function),
    );
    expect(calls("move_link_archive")).toEqual([
      { from: "Links/Old.md", to: "Links/New.md", files: [".archive/Old.html"] },
    ]);
    const text = files.get("/v/Links/New.md")!;
    expect(text).toContain("title: New\n");
    expect(text).toContain("- .archive/New.html\n");
  });

  it("renames in place like the dialog: a new title through save, a failure as a notice", async () => {
    target = "Links/New.md";
    const link = (await service().read("Links/Old.md")).link;
    await service().rename(link, "New", "Links");
    expect(ops.relocate).toHaveBeenCalledWith(
      "/v/Links/Old.md",
      "/v/Links/New.md",
      expect.any(Function),
    );
    expect(files.get("/v/Links/New.md")).toContain("title: New\n");
  });

  it("changes nothing when the user declines the rename", async () => {
    target = "Links/New.md";
    ops.relocate.mockResolvedValue(false);
    await expect(service().save("Links/Old.md", { title: "New" }, "Links")).resolves.toBe(false);
    expect(files.get("/v/Links/Old.md")).toBe(NOTE);
    expect(calls("move_link_archive")).toEqual([]);
  });

  it("says when the archive could not follow", async () => {
    target = "Links/New.md";
    const answers = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "move_link_archive") return { files: [], failed: ["in use"] };
      return answers(command, args);
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(service().save("Links/Old.md", {}, "Links")).resolves.toBe(true);
    expect(tabs.notice()).toContain("in use");
  });

  it("rejects a note that is no link note", async () => {
    files.set("/v/Links/Old.md", "text");
    await expect(service().save("Links/Old.md", {}, "Links")).rejects.toThrow(/not a link note/);
  });

  it("deletes without asking: the note and its archive go to the trash and the toast offers Undo", async () => {
    await service().delete(await link());
    expect(ask).not.toHaveBeenCalled();
    expect(ops.trashRestorable).toHaveBeenCalledWith("/v/Links/Old.md");
    expect(calls("trash_link_archive")).toEqual([
      { note: "Links/Old.md", files: [".archive/Old.html"] },
    ]);
    expect(undo.notice()).toMatchObject({ text: "Deleted “Old”", undo: true });
  });

  it("Undo puts the note and its archive files back", async () => {
    await service().delete(await link());
    await undo.notice()!.run!();
    expect(ops.restore).toHaveBeenCalledWith("/v/.trash/Old.md", "/v/Links/Old.md");
    expect(calls("restore_link_archive")).toEqual([
      { note: "Links/Old.md", files: [{ file: ".archive/Old.html", name: "Old 2.html" }] },
    ]);
    expect(undo.notice()).toMatchObject({ text: "Restored “Old”", undo: false });
  });

  it("Undo does nothing in another vault", async () => {
    await service().delete(await link());
    const { run } = undo.notice()!;
    vaultRoot.set("/other");
    await run!();
    expect(ops.restore).not.toHaveBeenCalled();
  });

  it("says why Undo failed", async () => {
    await service().delete(await link());
    ops.restore.mockRejectedValueOnce(new Error("already exists"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await undo.notice()!.run!();
    expect(tabs.notice()).toBe(
      "Old was not restored: Error: already exists".replace("Error: ", ""),
    );
  });

  it("offers no Undo and keeps the archive when the note cannot be trashed", async () => {
    ops.trashRestorable.mockRejectedValueOnce(new Error("locked"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await service().delete(await link());
    expect(calls("trash_link_archive")).toEqual([]);
    expect(undo.notice()).toBeNull();
    expect(tabs.notice()).toBe("Old was not deleted: locked");
  });

  it("moves a link into a folder without the dialog", async () => {
    target = "Links/Dev/Old.md";
    await service().move(await link(), "Links/Dev");
    expect(calls("link_target")).toEqual([
      expect.objectContaining({ from: "Links/Old.md", folder: "Links/Dev" }),
    ]);
    expect(service().dialog()).toBeNull();
  });

  it("marks and pins the note", async () => {
    const item = await link();
    await service().setStatus(item, "read");
    await service().setPinned(item, true);
    expect(files.get("/v/Links/Old.md")).toContain("status: read\n");
    expect(files.get("/v/Links/Old.md")).toContain("pinned: true\n");
  });

  describe("several links", () => {
    const two = async () => {
      files.set(
        "/v/Links/B.md",
        NOTE.replace("title: Old", "title: B").replace("tags: []", "tags: [x]"),
      );
      return [await link(), (await service().read("Links/B.md")).link];
    };

    it("adds a tag once and keeps the other tags", async () => {
      const items = await two();
      await expect(service().addTagTo(items, "x")).resolves.toEqual([]);
      await service().addTagTo(items, "y");
      expect(files.get("/v/Links/B.md")).toContain("tags: [x, y]");
      expect(files.get("/v/Links/Old.md")).toMatch(/tags:[\s\S]*x[\s\S]*y/);
    });

    it("names the note that cannot be written and changes the others", async () => {
      const items = await two();
      const answers = vi.mocked(invoke).getMockImplementation()!;
      vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
        if (
          command === "replace_text_file" &&
          (args as { path: string }).path === "/v/Links/Old.md"
        )
          throw new Error("changed on disk");
        return answers(command, args as never);
      });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      await expect(service().setStatusOf(items, "read")).resolves.toEqual(["Links/Old.md"]);
      expect(files.get("/v/Links/B.md")).toContain("status: read\n");
      expect(tabs.notice()).toBe("Not marked read: Old (changed on disk)");
    });

    it("pins and unpins", async () => {
      const items = await two();
      await service().setPinnedOf(items, true);
      expect(files.get("/v/Links/B.md")).toContain("pinned: true\n");
      await service().setPinnedOf(items, false);
      expect(files.get("/v/Links/B.md")).not.toContain("pinned");
    });
  });

  describe("moving and deleting several links (#1028)", () => {
    const names = ["A", "B", "C", "D", "E"];
    const five = async () => {
      for (const name of names) {
        files.set(
          `/v/Links/${name}.md`,
          NOTE.replace("title: Old", `title: ${name}`).replace("Old.html", `${name}.html`),
        );
      }
      return Promise.all(
        names.map(async (name) => (await service().read(`Links/${name}.md`)).link),
      );
    };
    const movedAll = (except: string[] = []) => ({
      moved: names
        .filter((n) => !except.includes(n))
        .map((n) => ({
          from: `Links/${n}.md`,
          to: `Links/Dev/${n}.md`,
          archive: [`.archive/${n}.html`],
        })),
      failed: except.map((n) => ({ path: `Links/${n}.md`, reason: "locked" })),
      relinked: [],
      warnings: [],
    });

    it("moves five links in one operation and one Undo brings them back", async () => {
      const items = await five();
      ops.moveLinks.mockResolvedValue(movedAll());
      await expect(service().moveAll(items, "Links/Dev")).resolves.toEqual([]);
      expect(ops.moveLinks).toHaveBeenCalledTimes(1);
      expect(ops.moveLinks).toHaveBeenCalledWith(
        names.map((n) => ({
          from: `Links/${n}.md`,
          folder: "Links/Dev",
          archive: [`.archive/${n}.html`],
        })),
      );
      expect(undo.notice()).toMatchObject({ text: "Moved 5 links to “Dev”", undo: true });
      ops.moveLinks.mockResolvedValue({ ...movedAll(), moved: movedAll().moved.slice(0, 5) });
      await undo.notice()!.run!();
      expect(ops.moveLinks).toHaveBeenCalledTimes(2);
      expect(ops.moveLinks).toHaveBeenLastCalledWith(
        names.map((n) => ({
          from: `Links/Dev/${n}.md`,
          to: `Links/${n}.md`,
          archive: [`.archive/${n}.html`],
        })),
        false,
      );
      expect(undo.notice()).toMatchObject({ text: "Moved back 5 links", undo: false });
    });

    it("names the link that fails and Undo takes back only the moved ones", async () => {
      const items = await five();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      ops.moveLinks.mockResolvedValue(movedAll(["C"]));
      await expect(service().moveAll(items, "Links/Dev")).resolves.toEqual(["Links/C.md"]);
      expect(tabs.notice()).toBe("Not moved: C (locked).");
      expect(undo.notice()).toMatchObject({ text: "Moved 4 links to “Dev”" });
      await undo.notice()!.run!();
      const back = ops.moveLinks.mock.calls.at(-1)![0] as { from: string }[];
      expect(back.map(({ from }) => from)).toEqual(
        ["A", "B", "D", "E"].map((n) => `Links/Dev/${n}.md`),
      );
    });

    it("names a link that cannot be read and moves the others", async () => {
      const items = await five();
      files.delete("/v/Links/B.md");
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      ops.moveLinks.mockResolvedValue({ ...movedAll(["B"]), failed: [] });
      const failed = await service().moveAll(items, "Links/Dev");
      expect(failed).toEqual(["Links/B.md"]);
      const asked = ops.moveLinks.mock.calls[0]![0] as { from: string }[];
      expect(asked.map(({ from }) => from)).not.toContain("Links/B.md");
      expect(tabs.notice()).toMatch(/^Not moved: B \(/);
    });

    it("changes nothing when the update of the links is declined", async () => {
      const items = await five();
      ops.moveLinks.mockResolvedValue(null);
      await expect(service().moveAll(items, "Links/Dev")).resolves.toEqual([]);
      expect(undo.notice()).toBeNull();
      expect(tabs.notice()).toBeNull();
    });

    it("leaves a link that is in the folder already", async () => {
      const items = await five();
      await expect(service().moveAll(items, "Links")).resolves.toEqual([]);
      expect(ops.moveLinks).not.toHaveBeenCalled();
      expect(undo.notice()).toBeNull();
    });

    const trashedAll = (except: string[] = []) => ({
      trashed: names
        .filter((n) => !except.includes(n))
        .map((n) => ({
          path: `Links/${n}.md`,
          trashed: `.trash/${n}.md`,
          files: [{ file: `.archive/${n}.html`, name: `${n}.html` }],
        })),
      failed: except.map((n) => ({ path: `Links/${n}.md`, reason: "locked" })),
      warnings: [],
    });

    it("deletes five links after one confirmation and one Undo restores them with their archive files", async () => {
      const items = await five();
      vi.mocked(ask).mockResolvedValue(true);
      ops.trashLinks.mockResolvedValue(trashedAll());
      await expect(service().deleteAll(items)).resolves.toEqual([]);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(vi.mocked(ask).mock.calls[0]![0]).toContain("Delete 5 links?");
      expect(ops.trashLinks).toHaveBeenCalledWith(
        names.map((n) => ({ path: `Links/${n}.md`, archive: [`.archive/${n}.html`] })),
      );
      expect(undo.notice()).toMatchObject({ text: "Deleted 5 links", undo: true });
      ops.restoreLinks.mockResolvedValue({
        restored: names.map((n) => `Links/${n}.md`),
        failed: [],
        warnings: [],
      });
      await undo.notice()!.run!();
      expect(ops.restoreLinks).toHaveBeenCalledWith(trashedAll().trashed);
      expect(undo.notice()).toMatchObject({ text: "Restored 5 links", undo: false });
    });

    it("deletes nothing when the confirmation is declined", async () => {
      const items = await five();
      vi.mocked(ask).mockResolvedValue(false);
      await expect(service().deleteAll(items)).resolves.toEqual([]);
      expect(ops.trashLinks).not.toHaveBeenCalled();
      expect(undo.notice()).toBeNull();
    });

    it("names a link that cannot be deleted, deletes the others and Undo restores only those", async () => {
      const items = await five();
      vi.mocked(ask).mockResolvedValue(true);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      ops.trashLinks.mockResolvedValue(trashedAll(["D"]));
      await expect(service().deleteAll(items)).resolves.toEqual(["Links/D.md"]);
      expect(tabs.notice()).toBe("Not deleted: D (locked).");
      ops.restoreLinks.mockResolvedValue({ restored: [], failed: [], warnings: [] });
      await undo.notice()!.run!();
      expect(ops.restoreLinks).toHaveBeenCalledWith(trashedAll(["D"]).trashed);
    });

    it("Undo of a batch does nothing in another vault", async () => {
      const items = await five();
      vi.mocked(ask).mockResolvedValue(true);
      ops.trashLinks.mockResolvedValue(trashedAll());
      await service().deleteAll(items);
      vaultRoot.set("/other");
      await undo.notice()!.run!();
      expect(ops.restoreLinks).not.toHaveBeenCalled();
    });
  });

  it("opens the original page and copies the URL", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const item = await link();
    await service().openOriginal(item);
    await service().copyUrl(item);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a");
    expect(writeText).toHaveBeenCalledWith("https://example.com/a");
    await service().copyUrl({ ...item, url: null });
    expect(tabs.notice()).toBe("Old has no web address.");
  });

  describe("export", () => {
    it("writes all links to the chosen file and counts them", async () => {
      vi.mocked(save).mockResolvedValue("/out/v links.html");
      vi.mocked(invoke).mockResolvedValue({ links: 3, skipped: 0 });
      await service().exportLinks();
      expect(vi.mocked(save).mock.calls[0]![0]).toMatchObject({
        defaultPath: "v links.html",
        filters: [{ name: "Bookmarks", extensions: ["html"] }],
      });
      expect(calls("export_links")).toEqual([{ file: "/out/v links.html", collection: null }]);
      expect(tabs.notice()).toBe("Exported 3 links.");
    });

    it("writes only the collection of the menu", async () => {
      vi.mocked(save).mockResolvedValue("/out/dev.html");
      vi.mocked(invoke).mockResolvedValue({ links: 1, skipped: 2 });
      await service().exportLinks("Work/Dev");
      expect(calls("export_links")).toEqual([{ file: "/out/dev.html", collection: "Work/Dev" }]);
      expect(tabs.notice()).toBe("Exported 1 link, 2 without a web address left out.");
    });

    it("writes nothing when the save dialog is cancelled", async () => {
      vi.mocked(save).mockResolvedValue(null);
      await service().exportLinks();
      expect(calls("export_links")).toEqual([]);
      expect(tabs.notice()).toBeNull();
    });

    it("shows the message of a failed export", async () => {
      vi.mocked(save).mockResolvedValue("/out/x.html");
      vi.mocked(invoke).mockRejectedValue("disk full");
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      await service().exportLinks();
      expect(tabs.notice()).toBe("The links were not exported: disk full");
    });

    it("offers the palette command in an open vault only", () => {
      const command = linkCommands(service()).find((c) => c.id === "export-links")!;
      expect(command.title).toBe("Export links as bookmarks…");
      expect(command.group).toBe("File");
      expect(command.when!()).toBe(true);
      vaultRoot.set(null);
      expect(command.when!()).toBe(false);
    });
  });

  describe("archive again", () => {
    const answer = (result: () => unknown) => {
      const before = vi.mocked(invoke).getMockImplementation()!;
      vi.mocked(invoke).mockImplementation(async (command, args) =>
        command === "archive_link_again" ? result() : before(command, args),
      );
    };

    it("flushes the open editor, then queues the note", async () => {
      const old = await link();
      const order: string[] = [];
      const flush = async () => void order.push("flush");
      tabs.tabsOf.mockReturnValueOnce([{ editor: { handle: { flush } } }]);
      answer(() => {
        order.push("queue");
        return ["html", "reader"];
      });
      await service().archiveAgain(old);
      expect(order).toEqual(["flush", "queue"]);
      expect(calls("archive_link_again")).toEqual([{ note: "Links/Old.md" }]);
      expect(tabs.notice()).toBe("Archiving “Old” again…");
      expect(files.get("/v/Links/Old.md")).toBe(NOTE);
    });

    it("says when there is nothing to make", async () => {
      answer(() => []);
      await service().archiveAgain(await link());
      expect(tabs.notice()).toContain("Nothing to archive");
    });

    it("reports a failure as a notice", async () => {
      answer(() => {
        throw new Error("the archive queue is not running");
      });
      await service().archiveAgain(await link());
      expect(tabs.notice()).toBe("Old was not archived again: the archive queue is not running");
    });

    it("asks for a web address", async () => {
      await service().archiveAgain({ ...(await link()), url: null });
      expect(calls("archive_link_again")).toEqual([]);
      expect(tabs.notice()).toBe("Old has no web address.");
    });

    it("is a command of the palette for a link with a web address", async () => {
      answer(() => ["html"]);
      path.set("/v/Links/Old.md");
      content.set(NOTE);
      const command = linkCommands(service()).find((c) => c.id === "archive-link-again")!;
      expect(command.title).toBe("Archive link again");
      await command.run();
      expect(calls("archive_link_again")).toEqual([{ note: "Links/Old.md" }]);
      content.set(NOTE.replace("url: https://example.com/a\n", ""));
      expect(command.when!()).toBe(false);
    });
  });

  describe("commands", () => {
    const offered = () =>
      linkCommands(service())
        .filter((c) => c.when!())
        .map((c) => c.id);
    const openNote = (text: string, at = "/v/Links/Old.md") => {
      path.set(at);
      content.set(text);
    };

    it("offers none without a link note in the active tab", () => {
      // The export needs a vault, not a link note.
      expect(offered()).toEqual(["export-links"]);
      openNote("# A note\n");
      expect(offered()).toEqual(["export-links"]);
      openNote(NOTE, "/elsewhere/Old.md");
      expect(offered()).toEqual(["export-links"]);
    });

    it("offers every action of the menu for the link note", () => {
      openNote(NOTE);
      expect(offered()).toEqual([
        "export-links",
        "edit-link",
        "pin-link",
        "mark-link-read",
        "move-link",
        "open-link-original",
        "copy-link-url",
        "archive-link-again",
        "delete-link",
      ]);
      openNote(NOTE.replace("status: unread", "status: read\npinned: true"));
      expect(offered()).toContain("unpin-link");
      expect(offered()).toContain("mark-link-unread");
      expect(offered()).not.toContain("pin-link");
    });

    it("moves in a second step of the palette that lists the collections", async () => {
      openNote(NOTE);
      vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
        const a = args as Record<string, string>;
        if (command === "list_folders") return ["Reading", "Reading/Long", "Misc"];
        if (command === "read_text_file") return files.get(a["path"]!);
        if (command === "replace_text_file") files.set(a["path"]!, a["content"]!);
        if (command === "link_target") return "Links/Misc/Old.md";
        if (command === "move_link_archive") return { files: [], failed: [] };
        return undefined;
      });
      await linkCommands(service())
        .find((c) => c.id === "move-link")!
        .run();
      expect(service().dialog()).toBeNull();
      const choices = palette.choose.mock.calls[0]![0] as {
        label: string;
        current?: boolean;
        run: () => unknown;
      }[];
      expect(choices.map((c) => [c.label, c.current])).toEqual([
        ["Links", true],
        ["Misc", false],
        ["Reading", false],
        ["Reading / Long", false],
        ["New collection…", undefined],
      ]);
      await choices[1]!.run();
      expect(files.get("Links/Misc/Old.md") ?? files.get("/v/Links/Misc/Old.md")).toBeDefined();
    });
  });
});
