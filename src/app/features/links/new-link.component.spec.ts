// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import type { ComponentFixture } from "@angular/core/testing";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ readText: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import type { LinkSaved } from "../../core/file/backend";
import { NewLinkService } from "../../core/links/new-link.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CollectionActionsService } from "./collection-actions.service";
import { LinksViewService } from "../../core/links/links-view.service";
import { NewLinkComponent } from "./new-link.component";

const saved = (over: Partial<LinkSaved> = {}): LinkSaved => ({
  path: "/v/Links/Recipes/Page.md",
  created: true,
  warning: null,
  fetchError: null,
  archiving: false,
  ...over,
});

describe("NewLinkComponent", () => {
  const dialog = signal<{ folder: string; url?: string } | null>(null);
  const newLink = { dialog, linksFolder: signal("Links"), close: vi.fn() };
  const tabs = { notice: signal<string | null>(null), openPinned: vi.fn() };
  const collections = { create: vi.fn() };
  const workspace = { vaultRoot: signal("/v"), reloadTree: vi.fn() };
  let answer: () => Promise<LinkSaved>;
  let fixture: ComponentFixture<NewLinkComponent>;
  // hx-dialog renders its content in the overlay, outside the host element.
  const el = document.body;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.clearAllMocks();
    tabs.notice.set(null);
    tabs.openPinned.mockResolvedValue(undefined);
    workspace.reloadTree.mockResolvedValue(undefined);
    vi.mocked(readText).mockResolvedValue("");
    collections.create.mockImplementation(async (_: string | null, name: string) => name.trim());
    answer = async () => saved();
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "list_folders") return ["Recipes"];
      if (command === "tags")
        return [
          { tag: "food", count: 2 },
          { tag: "reading", count: 1 },
        ];
      if (command === "clip_link") return answer();
      return undefined;
    });
    dialog.set({ folder: "Links/Recipes" });
  });

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };

  async function render() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: NewLinkService, useValue: newLink },
        { provide: CollectionActionsService, useValue: collections },
        { provide: TabsService, useValue: tabs },
        { provide: WorkspaceService, useValue: workspace },
      ],
    });
    TestBed.overrideComponent(NewLinkComponent, {
      set: {
        templateUrl: undefined,
        styleUrl: undefined,
        template: readFileSync("src/app/features/links/new-link.component.html", "utf8"),
      },
    });
    fixture = TestBed.createComponent(NewLinkComponent);
    await settle();
  }

  const field = (selector: string) => el.querySelector<HTMLInputElement>(`input.${selector}`)!;
  const type = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
  };
  const button = (label: string) =>
    [...el.querySelectorAll<HTMLButtonElement>(".hx-dialog-footer button")].find(
      (b) => b.textContent!.trim() === label,
    )!;
  const submit = async () => {
    el.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
  };
  const clipped = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "clip_link");
  const alert = () => el.querySelector(".hx-message")?.textContent?.trim() ?? "";

  it("prefills the URL from a clipboard that holds one", async () => {
    vi.mocked(readText).mockResolvedValue(" https://example.com/page \n");
    await render();
    expect(field("url").value).toBe("https://example.com/page");
    fixture.destroy();
  });

  it("starts with the URL of the dialog and does not read the clipboard", async () => {
    dialog.set({ folder: "Links", url: "https://example.com/given" });
    vi.mocked(readText).mockResolvedValue("https://example.com/clip");
    await render();
    expect(field("url").value).toBe("https://example.com/given");
    expect(readText).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it("leaves the URL empty for other clipboard text and for a clipboard that fails", async () => {
    for (const clip of [
      () => Promise.resolve("a note about https://example.com"),
      () => Promise.reject(new Error("no text")),
    ]) {
      vi.mocked(readText).mockImplementation(clip);
      await render();
      expect(field("url").value).toBe("");
      fixture.destroy();
    }
  });

  it("saves the URL with the collection, the tags and the description", async () => {
    await render();
    type(field("url"), " https://example.com/page ");
    const tag = field("tag");
    type(tag, "#food");
    tag.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    fixture.detectChanges();
    expect(el.querySelector('[aria-label="Tags of the link"]')!.textContent).toContain("food");
    // A chosen tag is not offered again; what is left in the field counts too.
    expect(
      [...el.querySelectorAll("#new-link-tags option")].map((o) => o.getAttribute("value")),
    ).toEqual(["reading"]);
    type(tag, "later, Food");
    type(el.querySelector("textarea")!, " Soup ");
    await submit();
    expect(clipped()).toEqual([
      [
        "clip_link",
        {
          root: "/v",
          url: "https://example.com/page",
          tags: ["food", "later"],
          folder: "Links/Recipes",
          description: "Soup",
        },
      ],
    ]);
    expect(workspace.reloadTree).toHaveBeenCalled();
    expect(newLink.close).toHaveBeenCalled();
    expect(tabs.openPinned).not.toHaveBeenCalled();
    const view = TestBed.inject(LinksViewService);
    expect([view.page(), view.collection()]).toEqual(["links", "Recipes"]);
    fixture.destroy();
  });

  it("falls back to the links folder when the start folder is gone", async () => {
    dialog.set({ folder: "Links/Gone" });
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(clipped()[0]![1]).toMatchObject({ folder: "Links", description: null, tags: [] });
    fixture.destroy();
  });

  it("shows progress and cannot be closed while the page is fetched", async () => {
    let finish!: (value: LinkSaved) => void;
    answer = () => new Promise((resolve) => (finish = resolve));
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(el.querySelector('[role="status"]')!.textContent).toContain("Fetching the page");
    expect(el.querySelector("hx-progress-bar")).not.toBeNull();
    expect(button("Cancel").disabled).toBe(true);
    await submit();
    expect(clipped()).toHaveLength(1);
    finish(saved());
    await settle();
    expect(newLink.close).toHaveBeenCalled();
    fixture.destroy();
  });

  it("opens the note of a URL that is saved already and says so", async () => {
    answer = async () => saved({ created: false, path: "/v/Links/Old.md" });
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(tabs.openPinned).toHaveBeenCalledWith("/v/Links/Old.md");
    expect(tabs.notice()).toBe("Already saved: Old.md");
    expect(newLink.close).toHaveBeenCalled();
    fixture.destroy();
  });

  it("refuses an empty and an invalid URL in the dialog", async () => {
    await render();
    await submit();
    expect(alert()).toContain("A link needs a URL");
    type(field("url"), "file:///etc/passwd");
    await submit();
    expect(alert()).toContain("Not an http or https address");
    expect(clipped()).toEqual([]);
    expect(newLink.close).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it("shows the error of a save that failed and lets it be tried again", async () => {
    answer = () => Promise.reject("the folder cannot be written");
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(alert()).toContain("the folder cannot be written");
    expect(newLink.close).not.toHaveBeenCalled();
    expect(button("Cancel").disabled).toBe(false);
    await submit();
    expect(clipped()).toHaveLength(2);
    fixture.destroy();
  });

  it("says why a page was not fetched and opens the saved note on request", async () => {
    answer = async () => saved({ fetchError: "network unreachable" });
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(alert()).toContain("saved with its URL only");
    expect(alert()).toContain("network unreachable");
    expect(newLink.close).not.toHaveBeenCalled();
    expect(el.querySelector("form")).toBeNull();
    button("Open note").click();
    await settle();
    expect(newLink.close).toHaveBeenCalled();
    expect(tabs.openPinned).toHaveBeenCalledWith("/v/Links/Recipes/Page.md");
    fixture.destroy();
  });

  it("closes without opening anything when the vault changed meanwhile", async () => {
    answer = async () => {
      workspace.vaultRoot.set("/other");
      return saved({ created: false });
    };
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(newLink.close).toHaveBeenCalled();
    expect(tabs.openPinned).not.toHaveBeenCalled();
    expect(workspace.reloadTree).not.toHaveBeenCalled();
    workspace.vaultRoot.set("/v");
    fixture.destroy();
  });

  it("closes after the note is saved and says that the copies follow", async () => {
    answer = async () => saved({ archiving: true });
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(tabs.notice()).toBe("Saved, archiving…");
    expect(newLink.close).toHaveBeenCalled();
    fixture.destroy();
  });

  it("closes without a notice when there is nothing to archive", async () => {
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(tabs.notice()).toBeNull();
    expect(newLink.close).toHaveBeenCalled();
    fixture.destroy();
  });

  it("passes on a warning of a save that worked", async () => {
    answer = async () => saved({ warning: "saved without the pdf archive" });
    await render();
    type(field("url"), "https://example.com/page");
    await submit();
    expect(tabs.notice()).toBe("Link saved. saved without the pdf archive");
    expect(newLink.close).toHaveBeenCalled();
    fixture.destroy();
  });

  /** Chooses "New collection…" in the select of the dialog. */
  const chooseNew = async () => {
    const component = fixture.componentInstance as unknown as {
      choice: { choose: (value: string) => void; options: (f: string[]) => { value: string }[] };
    };
    component.choice.choose(component.choice.options([]).at(-1)!.value);
    await settle();
  };

  it("lists New collection… last and saves the link into the collection it creates", async () => {
    await render();
    await chooseNew();
    type(field("url"), "https://example.com/page");
    type(field("new-collection"), " Soup ");
    await submit();
    // The new collection goes below the collection that was chosen before.
    expect(collections.create).toHaveBeenCalledWith("Recipes", " Soup ", false);
    expect(clipped()[0]![1]).toMatchObject({ folder: "Links/Soup" });
    expect(newLink.close).toHaveBeenCalled();
    fixture.destroy();
  });

  it("refuses an invalid or taken name in the dialog and writes no note", async () => {
    collections.create.mockRejectedValue(new Error("“Soup” exists already."));
    await render();
    await chooseNew();
    type(field("url"), "https://example.com/page");
    type(field("new-collection"), "Soup");
    await submit();
    expect(alert()).toContain("“Soup” exists already.");
    expect(clipped()).toHaveLength(0);
    expect(newLink.close).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it("keeps the collection and the dialog open when the save fails after it", async () => {
    answer = async () => Promise.reject(new Error("disk full"));
    await render();
    await chooseNew();
    type(field("url"), "https://example.com/page");
    type(field("new-collection"), "Soup");
    await submit();
    expect(alert()).toContain("disk full");
    answer = async () => saved();
    await submit();
    expect(collections.create).toHaveBeenCalledTimes(1);
    expect(clipped()).toHaveLength(2);
    expect(clipped()[1]![1]).toMatchObject({ folder: "Links/Soup" });
    fixture.destroy();
  });
});
