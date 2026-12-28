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

import { NoteEditService } from "../../core/file/note-edit.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultUndoService } from "../../core/workspace/vault-undo.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import type { LinkItem } from "../../core/links/link-list";
import { LinksViewService } from "../../core/links/links-view.service";
import { TagActionsService, tagChange, tagName } from "./tag-actions.service";
import { tagMenu } from "./tag-menu";

const link = (path: string, tags: string[]): LinkItem =>
  ({ path, title: path, tags, collection: "" }) as unknown as LinkItem;

describe("tagChange", () => {
  it("renames without regard to case and keeps the other tags", () => {
    expect(tagChange("Foo", "bar")(["a", "foo", "b"])).toEqual(["a", "bar", "b"]);
  });

  it("merges into an existing tag: the tag is there once", () => {
    expect(tagChange("a", "b")(["a", "b", "c"])).toEqual(["b", "c"]);
    expect(tagChange("b", "a")(["a", "b"])).toEqual(["a"]);
  });

  it("removes the tag, also written with a hash or as one text", () => {
    expect(tagChange("a", null)(["#a", "b"])).toEqual(["b"]);
    expect(tagChange("a", null)("a, b")).toEqual(["b"]);
  });

  it("leaves a value without the tag as it is", () => {
    const value = ["x"];
    expect(tagChange("a", "b")(value)).toBe(value);
    expect(tagChange("a", "b")(undefined)).toBeUndefined();
  });
});

describe("tagName", () => {
  it("trims and drops a hash, refuses an empty or split name", () => {
    expect(tagName("  #nix ")).toBe("nix");
    expect(() => tagName(" ")).toThrow("needs a name");
    expect(() => tagName("a b")).toThrow("no spaces");
    expect(() => tagName("a,b")).toThrow("no spaces");
  });
});

describe("TagActionsService", () => {
  const vaultRoot = signal<string | null>("/v");
  const tabs = { notice: signal<string | null>(null) };
  const notes = { editProperty: vi.fn() };
  const undo = { author: vi.fn(() => ({ name: null, email: null })), offer: vi.fn() };
  const made = { id: "t1", kind: "tags", message: "tags: x -> w, 2 links" };
  const links = [link("L/a.md", ["x", "y"]), link("L/b.md", ["X"]), link("L/c.md", ["z"])];
  const calls = (command: string) =>
    vi
      .mocked(invoke)
      .mock.calls.filter(([c]) => c === command)
      .map(([, args]) => args);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    vaultRoot.set("/v");
    tabs.notice.set(null);
    notes.editProperty.mockResolvedValue(undefined);
    vi.mocked(ask).mockResolvedValue(true);
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "git_checkpoint" ? true : command === "git_commit_operation" ? made : undefined,
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TabsService, useValue: tabs },
        { provide: NoteEditService, useValue: notes },
        { provide: VaultUndoService, useValue: undo },
        { provide: WorkspaceService, useValue: { vaultRoot } },
      ],
    });
  });

  const service = () => TestBed.inject(TagActionsService);

  it("renames the tag in the link notes that have it, as one commit that Undo offers", async () => {
    await service().rename("x", "w", links);
    expect(notes.editProperty.mock.calls.map(([path, property]) => [path, property])).toEqual([
      ["/v/L/a.md", "tags"],
      ["/v/L/b.md", "tags"],
    ]);
    const change = notes.editProperty.mock.calls[0]![2] as (v: unknown) => unknown;
    expect(change(["x", "y"])).toEqual(["w", "y"]);
    expect(calls("git_checkpoint")).toHaveLength(1);
    expect(calls("git_commit_operation")).toEqual([
      expect.objectContaining({
        kind: "tags",
        summary: "tags: x -> w, 2 links",
        paths: ["L/a.md", "L/b.md"],
      }),
    ]);
    expect(undo.offer).toHaveBeenCalledWith(made);
  });

  it("offers no Undo when the written notes made no commit, as ignored ones", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "git_checkpoint" ? true : null,
    );
    await service().rename("x", "w", links);
    expect(undo.offer).not.toHaveBeenCalled();
    expect(tabs.notice()).toBe("Changed 2 links.");
  });

  it("names a note that cannot be written, skips it and commits the others", async () => {
    notes.editProperty.mockImplementation(async (path: string) => {
      if (path === "/v/L/a.md") throw new Error("Invalid frontmatter: bad");
    });
    await service().rename("x", "w", links);
    expect(calls("git_commit_operation")).toEqual([expect.objectContaining({ paths: ["L/b.md"] })]);
    expect(tabs.notice()).toContain("L/a.md");
    expect(tabs.notice()).toContain("Invalid frontmatter");
  });

  it("commits nothing without Git and says how many links changed", async () => {
    vi.mocked(invoke).mockResolvedValue(false);
    await service().rename("x", "w", links);
    expect(calls("git_commit_operation")).toHaveLength(0);
    expect(tabs.notice()).toBe("Changed 2 links.");
  });

  it("follows a renamed tag that filters the page", async () => {
    const view = TestBed.inject(LinksViewService);
    view.openTag("x");
    await service().rename("x", "w", links);
    expect(view.tag()).toBe("w");
  });

  it("asks before it removes, with the number of links", async () => {
    await service().remove("x", links);
    expect(vi.mocked(ask).mock.calls[0]![0]).toContain("2 links");
    const change = notes.editProperty.mock.calls[0]![2] as (v: unknown) => unknown;
    expect(change(["x", "y"])).toEqual(["y"]);
    expect(calls("git_commit_operation")).toHaveLength(1);
  });

  it("removes nothing when the user declines", async () => {
    vi.mocked(ask).mockResolvedValue(false);
    await service().remove("x", links);
    expect(notes.editProperty).not.toHaveBeenCalled();
    expect(calls("git_checkpoint")).toHaveLength(0);
  });

  it("keeps the edit open with the reason for a refused name", async () => {
    const actions = service();
    actions.beginRename("x");
    expect(await actions.commitEdit("a b", links)).toBe(false);
    expect(actions.editing()).toBe("x");
    expect(actions.editError()).not.toBe("");
    expect(await actions.commitEdit("x", links)).toBe(true);
    expect(actions.editing()).toBeNull();
    expect(notes.editProperty).not.toHaveBeenCalled();
  });

  it("renames through the edit and ends it", async () => {
    const actions = service();
    actions.beginRename("x");
    expect(await actions.commitEdit(" w ", links)).toBe(true);
    expect(actions.editing()).toBeNull();
    expect(notes.editProperty).toHaveBeenCalledTimes(2);
  });

  it("has Rename and Remove from all links in its menu", async () => {
    const actions = service();
    const [group] = tagMenu("x", actions, () => links);
    expect(group!.items!.map((item) => item.label)).toEqual(["Rename", "Remove from all links"]);
    group!.items![1]!.command!({} as never);
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
  });
});
