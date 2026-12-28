// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";

import { NewLinkService } from "../../core/links/new-link.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CollectionActionsService } from "./collection-actions.service";
import { LinkActionsService, type LinkDialog } from "../../core/links/link-actions.service";
import { LinkDialogComponent } from "./link-dialog.component";
import { readLinkNote } from "../../core/links/link-note";

const NOTE = `---
type: link
url: https://example.com/a
title: Old
tags:
  - reading
status: unread
description: About
---
`;

describe("LinkDialogComponent", () => {
  const dialog = signal<LinkDialog | null>(null);
  const actions = { dialog, close: vi.fn(), read: vi.fn(), save: vi.fn() };
  const collections = { create: vi.fn() };

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    actions.read.mockResolvedValue(readLinkNote("Links/Old.md", NOTE, "Links"));
    actions.save.mockResolvedValue(true);
    collections.create.mockImplementation(async (_: string | null, name: string) => name.trim());
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "list_folders") return ["Recipes"];
      if (command === "tags") return [{ tag: "food", count: 1 }];
      return undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: LinkActionsService, useValue: actions },
        { provide: CollectionActionsService, useValue: collections },
        { provide: NewLinkService, useValue: { linksFolder: signal("Links") } },
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      ],
    });
    TestBed.overrideComponent(LinkDialogComponent, { set: { styleUrl: undefined } });
  });

  let destroy: () => void = () => undefined;
  afterEach(() => destroy());

  async function shown(mode: LinkDialog["mode"] = "edit", create = false) {
    dialog.set({ mode, path: "Links/Old.md", ...(create ? { create } : {}) });
    const fixture = TestBed.createComponent(LinkDialogComponent);
    destroy = () => fixture.destroy();
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        fixture.detectChanges();
        await new Promise((resolve) => setTimeout(resolve));
      }
      fixture.detectChanges();
    };
    await settle();
    const field = (name: string) =>
      document.querySelector<HTMLInputElement>(`#link-form .${name}`)!;
    const type = (name: string, text: string) => {
      field(name).value = text;
      field(name).dispatchEvent(new Event("input"));
    };
    const save = async () => {
      document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
      await settle();
    };
    return { field, type, save, settle, component: fixture.componentInstance };
  }

  it("shows the properties of the link", async () => {
    const { field } = await shown();
    expect(field("title").value).toBe("Old");
    expect(field("url").value).toBe("https://example.com/a");
    expect(field("description").value).toBe("About");
    expect(document.body.textContent).toContain("reading");
    expect(
      [...document.querySelectorAll("datalist option")].map((o) => o.getAttribute("value")),
    ).toEqual(["food"]);
    expect(field("collection")).not.toBeNull();
  });

  it("saves only what changed, with the typed tag", async () => {
    const { type, save } = await shown();
    type("title", "New");
    type("tag", "#food");
    await save();
    expect(actions.save).toHaveBeenCalledWith(
      "Links/Old.md",
      { title: "New", tags: ["reading", "food"] },
      "Links",
    );
    expect(actions.close).toHaveBeenCalled();
  });

  it("stays open when the rename is declined", async () => {
    actions.save.mockResolvedValue(false);
    const { save } = await shown();
    await save();
    expect(actions.close).not.toHaveBeenCalled();
  });

  it.each([
    ["title", " ", "A link needs a title."],
    ["url", "", "A link needs a URL."],
    ["url", "file:///x", "Not an http or https address."],
  ])("refuses the %s %j", async (name, text, reason) => {
    const { type, save } = await shown();
    type(name, text);
    await save();
    expect(document.body.textContent).toContain(reason);
    expect(actions.save).not.toHaveBeenCalled();
  });

  it("says why the link was not saved", async () => {
    actions.save.mockRejectedValue(new Error("read-only"));
    const { save } = await shown();
    await save();
    expect(document.body.textContent).toContain("read-only");
    expect(actions.close).not.toHaveBeenCalled();
  });

  it("says why the note cannot be edited", async () => {
    actions.read.mockRejectedValue(new Error("Links/Old.md is not a link note."));
    await shown();
    expect(document.body.textContent).toContain("is not a link note.");
    expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  });

  it("only asks for the collection to move a link", async () => {
    const { field, save } = await shown("move");
    expect(field("title")).toBeNull();
    expect(document.body.textContent).toContain("Move to collection");
    await save();
    expect(actions.save).toHaveBeenCalledWith("Links/Old.md", {}, "Links");
  });

  it("creates the collection typed after New collection… and saves the link into it", async () => {
    const { field, type, save, component } = await shown("edit", true);
    expect(field("new-collection")).not.toBeNull();
    type("new-collection", " Fresh ");
    await save();
    expect(collections.create).toHaveBeenCalledWith(null, " Fresh ", false);
    expect(actions.save).toHaveBeenCalledWith("Links/Old.md", {}, "Links/Fresh");
    expect(actions.close).toHaveBeenCalled();
    expect(component).toBeTruthy();
  });

  it("refuses an invalid or taken name with the reason and saves nothing", async () => {
    collections.create.mockRejectedValue(new Error("“Fresh” exists already."));
    const { type, save } = await shown("move", true);
    type("new-collection", "Fresh");
    await save();
    expect(document.body.textContent).toContain("“Fresh” exists already.");
    expect(actions.save).not.toHaveBeenCalled();
    expect(actions.close).not.toHaveBeenCalled();
  });

  it("keeps the created collection when the move fails, and a retry saves into it", async () => {
    actions.save.mockRejectedValueOnce(new Error("read-only"));
    const { type, save } = await shown("move", true);
    type("new-collection", "Fresh");
    await save();
    expect(document.body.textContent).toContain("read-only");
    expect(actions.close).not.toHaveBeenCalled();
    await save();
    expect(collections.create).toHaveBeenCalledTimes(1);
    expect(actions.save).toHaveBeenLastCalledWith("Links/Old.md", {}, "Links/Fresh");
    expect(actions.close).toHaveBeenCalled();
  });

  it("creates nothing when another field is refused", async () => {
    const { type, save } = await shown("edit", true);
    type("new-collection", "Fresh");
    type("title", " ");
    await save();
    expect(collections.create).not.toHaveBeenCalled();
  });
});
