// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { backend } from "../../core/file/backend";
import { NewLinkService } from "../../core/links/new-link.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LinkPasteService } from "./link-paste.service";
import { LinksViewService } from "./links-view.service";

describe("LinkPasteService", () => {
  const clip = vi.spyOn(backend, "clipLink");
  const tabs = { notice: signal<string | null>(null), openPinned: vi.fn() };
  const reloadTree = vi.fn();
  const root = signal<string | null>("/vault");
  const status = signal("unread");
  const search = signal("typed");

  const saved = (extra: object = {}) => ({
    path: "Links/Recipes/New.md",
    created: true,
    fetchError: null,
    archiving: false,
    warning: null,
    ...extra,
  });

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    tabs.notice.set(null);
    root.set("/vault");
    status.set("unread");
    search.set("typed");
    reloadTree.mockResolvedValue(undefined);
    clip.mockResolvedValue(saved() as never);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: NewLinkService, useValue: { linksFolder: () => "Links" } },
        { provide: TabsService, useValue: tabs },
        { provide: LinksViewService, useValue: { status, search } },
        { provide: WorkspaceService, useValue: { vaultRoot: root, reloadTree } },
      ],
    });
  });

  const service = () => TestBed.inject(LinkPasteService);

  it("saves a URL in the collection like New link: no tags, no description", async () => {
    expect(await service().paste(" https://example.com/a ", "Recipes")).toBe(true);
    expect(clip).toHaveBeenCalledWith("/vault", {
      url: "https://example.com/a",
      tags: [],
      folder: "Links/Recipes",
      description: null,
    });
    expect(reloadTree).toHaveBeenCalled();
    expect(search()).toBe("");
    expect(tabs.notice()).toBe("Link saved.");
  });

  it("saves into the links folder without a collection and shows unread links", async () => {
    status.set("read");
    await service().paste("https://example.com/a", null);
    expect(clip).toHaveBeenCalledWith("/vault", expect.objectContaining({ folder: "Links" }));
    expect(status()).toBe("unread");
  });

  it.each(["text", "ftp://example.com", "https://a.example/ b", ""])(
    "does nothing for %j",
    async (text) => {
      expect(await service().paste(text, null)).toBe(false);
      expect(clip).not.toHaveBeenCalled();
    },
  );

  it("does nothing without a vault", async () => {
    root.set(null);
    expect(await service().paste("https://example.com/a", null)).toBe(false);
    expect(clip).not.toHaveBeenCalled();
  });

  it("says that the copies are made in the background", async () => {
    clip.mockResolvedValue(saved({ archiving: true }) as never);
    await service().paste("https://example.com/a", null);
    expect(tabs.notice()).toBe("Saved, archiving…");
  });

  it("says why a page was not fetched", async () => {
    clip.mockResolvedValue(saved({ fetchError: "timeout" }) as never);
    await service().paste("https://example.com/a", null);
    expect(tabs.notice()).toBe("Link saved, but its page was not fetched: timeout");
  });

  it("opens the note of a URL that is saved already", async () => {
    clip.mockResolvedValue(saved({ created: false, path: "Links/Old.md" }) as never);
    await service().paste("https://example.com/a", null);
    expect(tabs.notice()).toBe("Already saved: Old.md");
    expect(tabs.openPinned).toHaveBeenCalledWith("Links/Old.md");
    expect(reloadTree).not.toHaveBeenCalled();
  });

  it("shows the reason when saving fails", async () => {
    clip.mockRejectedValue("disk full");
    expect(await service().paste("https://example.com/a", null)).toBe(true);
    expect(tabs.notice()).toBe("The link was not saved: disk full");
  });

  it("leaves the view alone when another vault was opened meanwhile", async () => {
    clip.mockImplementation(async () => {
      root.set("/other");
      return saved() as never;
    });
    await service().paste("https://example.com/a", null);
    expect(reloadTree).not.toHaveBeenCalled();
    expect(search()).toBe("typed");
  });
});
