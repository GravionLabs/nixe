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
import { ask } from "@tauri-apps/plugin-dialog";

import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CollectionActionsService, collectionName } from "./collection-actions.service";
import { LinkActionsService } from "../../core/links/link-actions.service";
import { collectionMenu } from "./collection-menu";
import { LinksViewService } from "../../core/links/links-view.service";

describe("CollectionActionsService", () => {
  let colors: Record<string, string>;
  let folders: Record<string, string[]>;
  let existing: Set<string>;
  let contents: { empty: boolean; clashes: string[] };
  const vaultRoot = signal<string | null>("/v");
  const tabs = { notice: signal<string | null>(null) };
  const ops = {
    createFolder: vi.fn(),
    rename: vi.fn(),
    move: vi.fn(),
    trash: vi.fn(),
    dissolveCollection: vi.fn(),
  };
  const links = { save: vi.fn(), exportLinks: vi.fn() };
  const calls = (command: string) =>
    vi
      .mocked(invoke)
      .mock.calls.filter(([c]) => c === command)
      .map(([, args]) => args);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    colors = { Work: "red" };
    folders = {};
    existing = new Set();
    contents = { empty: false, clashes: [] };
    vaultRoot.set("/v");
    tabs.notice.set(null);
    ops.createFolder.mockImplementation(async (dir: string, name: string) => `${dir}/${name}`);
    ops.rename.mockImplementation(
      async (path: string, name: string) => `${path.slice(0, path.lastIndexOf("/"))}/${name}`,
    );
    ops.move.mockImplementation(async ([from]: string[], dir: string) => [
      `${dir}/${from!.slice(from!.lastIndexOf("/") + 1)}`,
    ]);
    ops.trash.mockResolvedValue(null);
    ops.dissolveCollection.mockResolvedValue(undefined);
    links.save.mockResolvedValue(true);
    vi.mocked(ask).mockResolvedValue(true);
    vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
      const a = args as Record<string, string>;
      if (command === "link_colors") return { ...colors };
      if (command === "set_link_color") {
        if (a["color"] === null) delete colors[a["collection"]!];
        else colors[a["collection"]!] = a["color"]!;
        return { ...colors };
      }
      if (command === "list_folders") return folders[a["path"]!] ?? [];
      if (command === "path_exists") return existing.has(a["path"]!);
      if (command === "collection_contents") return contents;
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TabsService, useValue: tabs },
        { provide: VaultOpsService, useValue: ops },
        { provide: LinkActionsService, useValue: links },
        { provide: WorkspaceService, useValue: { vaultRoot, inboxRole: signal(null) } },
      ],
    });
  });

  const service = () => TestBed.inject(CollectionActionsService);
  const view = () => TestBed.inject(LinksViewService);

  it("creates a collection with the next free color and selects it", async () => {
    await service().create(null, "  Recipes ");
    expect(ops.createFolder).toHaveBeenCalledWith("/v/Links", "Recipes");
    expect(colors).toEqual({ Work: "red", Recipes: "orange" });
    expect(service().colors()).toEqual(colors);
    expect(view().collection()).toBe("Recipes");
    expect(view().page()).toBe("links");
  });

  it("creates for a dialog without opening the collection and returns its path", async () => {
    const created = await service().create("Work", "Old", false);
    expect(created).toBe("Work/Old");
    expect(view().collection()).toBeNull();
  });

  it("creates a sub collection in its parent, which opens", async () => {
    view().setCollapsed("Work", true);
    await service().create("Work", "Old");
    expect(ops.createFolder).toHaveBeenCalledWith("/v/Links/Work", "Old");
    expect(colors["Work/Old"]).toBe("orange");
    expect(view().collection()).toBe("Work/Old");
    expect(view().collapsed().has("Work")).toBe(false);
  });

  it("gives the least used color when every color is taken", async () => {
    colors = Object.fromEntries(
      ["red", "orange", "amber", "green", "teal", "blue", "violet", "pink", "red", "orange"].map(
        (color, i) => [`C${i}`, color],
      ),
    );
    await service().create(null, "New");
    expect(colors["New"]).toBe("amber");
  });

  it.each(["", "  ", "a/b", "a\\b", ".archive", "end.", "a:b", "a#b", "[x]", "a|b", "tab\tx"])(
    "refuses the name %j and creates nothing",
    async (name) => {
      await expect(service().create(null, name)).rejects.toThrow(/name/);
      expect(ops.createFolder).not.toHaveBeenCalled();
      expect(calls("set_link_color")).toEqual([]);
    },
  );

  it("refuses a taken name, also of a folder in another case or of a file", async () => {
    folders["/v/Links"] = ["Recipes", "Work/Sub"];
    existing.add("/v/Links/Note.md");
    await expect(service().create(null, "recipes")).rejects.toThrow("“recipes” exists already.");
    await expect(service().create(null, "Note.md")).rejects.toThrow("exists already");
    expect(ops.createFolder).not.toHaveBeenCalled();
    // A folder further down does not take the name.
    await expect(service().create(null, "Sub")).resolves.toBe("Sub");
  });

  it("trims the name", () => {
    expect(collectionName(" Reading list ")).toBe("Reading list");
  });

  it("renames the folder like the file tree and lets the view follow", async () => {
    view().openCollection("Work/Old/Deep");
    view().setCollapsed("Work/Old", true);
    await expect(service().rename("Work/Old", "New")).resolves.toBe(true);
    expect(ops.rename).toHaveBeenCalledWith("/v/Links/Work/Old", "New");
    expect(view().collection()).toBe("Work/New/Deep");
    expect([...view().collapsed()]).toEqual(["Work/New"]);
    expect(calls("link_colors")).toHaveLength(1);
  });

  it("changes nothing when the rename is declined, taken or invalid", async () => {
    view().openCollection("Work");
    ops.rename.mockImplementation(async (path: string) => path);
    await expect(service().rename("Work", "Job")).resolves.toBe(false);
    expect(view().collection()).toBe("Work");
    ops.rename.mockClear();
    folders["/v/Links"] = ["Home"];
    await expect(service().rename("Work", "home")).rejects.toThrow("exists already");
    await expect(service().rename("Work", "a/b")).rejects.toThrow("Not a valid name");
    await expect(service().rename("Work", "Work")).resolves.toBe(true);
    expect(ops.rename).not.toHaveBeenCalled();
  });

  it("renames to another case of the same name", async () => {
    folders["/v/Links"] = ["Work"];
    await expect(service().rename("Work", "work")).resolves.toBe(true);
    expect(ops.rename).toHaveBeenCalledWith("/v/Links/Work", "work");
  });

  it("moves a collection like the file tree; the colors and the view follow", async () => {
    view().openCollection("Bank/Email/Old");
    view().setCollapsed("Bank/Email", true);
    ops.move.mockImplementation(async () => {
      // The core re-keys the colors with the folder.
      colors = { Email: "teal", "Email/Old": "red" };
      return ["/v/Links/Email"];
    });
    await expect(service().move("Bank/Email", "")).resolves.toBe(true);
    expect(ops.move).toHaveBeenCalledExactlyOnceWith(["/v/Links/Bank/Email"], "/v/Links");
    expect(view().collection()).toBe("Email/Old");
    expect([...view().collapsed()]).toEqual(["Email"]);
    expect(service().colors()).toEqual({ Email: "teal", "Email/Old": "red" });
  });

  it("moves a collection into another one", async () => {
    view().openCollection("Email");
    await service().move("Email", "Bank");
    expect(ops.move).toHaveBeenCalledWith(["/v/Links/Email"], "/v/Links/Bank");
    expect(view().collection()).toBe("Bank/Email");
  });

  it.each([
    ["Work", "Work"],
    ["Work", "Work/Old"],
    ["Work", ""],
    ["Work/Old", "Work"],
  ])("does not move %j into %j", async (collection, target) => {
    await service().move(collection, target);
    expect(ops.move).not.toHaveBeenCalled();
  });

  it("changes nothing when the question about the links is declined", async () => {
    view().openCollection("Email");
    ops.move.mockResolvedValue([]);
    await expect(service().move("Email", "Bank")).resolves.toBe(false);
    expect(view().collection()).toBe("Email");
    expect(calls("link_colors")).toEqual([]);
  });

  it("names the clash when a dropped collection cannot move", async () => {
    view().openCollection("Email");
    ops.move.mockRejectedValue(new Error("Not moved: Email already exists in Bank."));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await service().dropCollection("Email", "Bank");
    expect(tabs.notice()).toBe("Not moved: Email already exists in Bank.");
    expect(view().collection()).toBe("Email");
  });

  it("opens the move dialog from the menu entry", async () => {
    const group = collectionMenu("Work/Dev", service())[0]!;
    group.items!.find((item) => item.label === "Move…")!.command!({} as never);
    await new Promise((resolve) => setTimeout(resolve));
    expect(service().moving()).toBe("Work/Dev");
  });

  it("stores a chosen color and the default color", async () => {
    await service().setColor("Work", "teal");
    expect(service().colors()).toEqual({ Work: "teal" });
    await service().setColor("Work", null);
    expect(service().colors()).toEqual({});
    expect(calls("set_link_color")).toEqual([
      { collection: "Work", color: "teal" },
      { collection: "Work", color: null },
    ]);
  });

  it("says when a color cannot be stored", async () => {
    vi.mocked(invoke).mockRejectedValue("newer schemaVersion");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await service().setColor("Work", "teal");
    expect(tabs.notice()).toBe("The color of “Work” was not stored: newer schemaVersion");
  });

  it("moves an empty collection to the trash without a question", async () => {
    contents = { empty: true, clashes: [] };
    view().openCollection("Work/Old");
    ops.trash.mockResolvedValue("The folder has a role.");
    await service().delete("Work/Old");
    expect(ask).not.toHaveBeenCalled();
    expect(ops.trash).toHaveBeenCalledWith("/v/Links/Work/Old");
    expect(ops.dissolveCollection).not.toHaveBeenCalled();
    expect(view().collection()).toBe("Work");
    expect(tabs.notice()).toBe("The folder has a role.");
  });

  it("asks before it moves the content into the parent", async () => {
    view().openCollection("Work/Old/Deep");
    await service().delete("Work/Old");
    expect(vi.mocked(ask).mock.calls[0]![0]).toContain("moves into “Work”");
    expect(ops.dissolveCollection).toHaveBeenCalledWith("Work/Old");
    expect(ops.trash).not.toHaveBeenCalled();
    // The sub collection went up with the content.
    expect(view().collection()).toBe("Work/Deep");
  });

  it("names the links folder as the parent of a top-level collection", async () => {
    view().openCollection("Work");
    await service().delete("Work");
    expect(vi.mocked(ask).mock.calls[0]![0]).toContain("moves into “Links”");
    expect(view().collection()).toBeNull();
  });

  it("changes nothing when the question is declined", async () => {
    vi.mocked(ask).mockResolvedValue(false);
    view().openCollection("Work");
    await service().delete("Work");
    expect(ops.dissolveCollection).not.toHaveBeenCalled();
    expect(ops.trash).not.toHaveBeenCalled();
    expect(view().collection()).toBe("Work");
  });

  it("moves nothing and names the clashes when a name is taken in the parent", async () => {
    contents = { empty: false, clashes: ["One.md", "Sub"] };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await service().delete("Work/Old");
    expect(ask).not.toHaveBeenCalled();
    expect(ops.dissolveCollection).not.toHaveBeenCalled();
    expect(tabs.notice()).toBe(
      "“Work/Old” was not deleted: One.md, Sub already in “Work”. Nothing was moved.",
    );
  });

  it("moves nothing when another vault was opened during the question", async () => {
    vi.mocked(ask).mockImplementation(async () => {
      vaultRoot.set("/other");
      return true;
    });
    await service().delete("Work");
    expect(ops.dissolveCollection).not.toHaveBeenCalled();
  });

  it("moves a dropped link into a collection or into the links folder", async () => {
    await service().drop("Links/One.md", "Work/Old");
    await service().drop("Links/Work/Two.md", "");
    expect(links.save.mock.calls).toEqual([
      ["Links/One.md", {}, "Links/Work/Old"],
      ["Links/Work/Two.md", {}, "Links"],
    ]);
  });

  it("does nothing for a drop on the own collection", async () => {
    await service().drop("Links/One.md", "");
    await service().drop("Links/Work/Two.md", "Work");
    expect(links.save).not.toHaveBeenCalled();
  });

  it("says why a dropped link did not move", async () => {
    links.save.mockRejectedValue(new Error("read-only"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await service().drop("Links/One.md", "Work");
    expect(tabs.notice()).toBe("One.md was not moved: read-only");
  });

  it("exports one collection from its menu entry", async () => {
    links.exportLinks.mockResolvedValue(undefined);
    const group = collectionMenu("Work/Dev", service())[0]!;
    const entry = group.items!.find((item) => item.label === "Export as bookmarks…")!;
    entry.command!({} as never);
    expect(links.exportLinks).toHaveBeenCalledExactlyOnceWith("Work/Dev");
  });

  describe("inline edit", () => {
    it("creates on commit and ends the edit", async () => {
      service().beginNew(null);
      expect(await service().commitEdit("Recipes")).toBe(true);
      expect(service().editing()).toBeNull();
      expect(view().collection()).toBe("Recipes");
    });

    it("cancels a new collection with an empty name", async () => {
      service().beginNew(null);
      expect(await service().commitEdit("  ")).toBe(true);
      expect(service().editing()).toBeNull();
    });

    it("keeps the edit open with the reason for a refused name", async () => {
      service().beginNew(null);
      expect(await service().commitEdit("a/b")).toBe(false);
      expect(service().editing()).toEqual({ mode: "new", parent: null });
      expect(service().editError()).toContain("Not a valid name");
      service().cancelEdit();
      expect(service().editError()).toBe("");
    });

    it("refuses an empty name for a rename", async () => {
      service().beginRename("Work");
      expect(await service().commitEdit("")).toBe(false);
      expect(service().editError()).toContain("needs a name");
      expect(service().editing()).toEqual({ mode: "rename", collection: "Work" });
    });

    it("starts one edit at a time and opens the parent of a new collection", () => {
      view().setCollapsed("Work", true);
      service().beginNew("Work");
      service().beginRename("Other");
      expect(service().editing()).toEqual({ mode: "new", parent: "Work" });
      expect(view().collapsed().has("Work")).toBe(false);
    });
  });
});
