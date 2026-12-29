// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
const opener = new OpenerFake();

import { backend } from "../../core/file/backend";
import { LinkClickService } from "../../core/links/link-click.service";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { DiffComponent } from "./diff.component";
import { OpenerService } from "../../core/dialog/opener.service";
import { OpenerFake } from "../../../testing/dialog-fake";

function render(
  oldText: string | null,
  newText: string | null,
  mode: "source" | "rendered",
): HTMLElement {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: OpenerService, useValue: opener },
      { provide: MarkdownService, useValue: { render: (t: string) => `<p>${t}</p>` } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } },
    ],
  });
  const fixture = TestBed.createComponent(DiffComponent);
  fixture.componentRef.setInput("oldText", oldText);
  fixture.componentRef.setInput("newText", newText);
  fixture.componentRef.setInput("oldLabel", "Last sync");
  fixture.componentRef.setInput("newLabel", "Now");
  fixture.componentRef.setInput("mode", mode);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe("DiffComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("shows the line diff with word highlights in source mode", () => {
    const el = render("the quick fox", "the slow fox", "source");
    expect(el.querySelector(".row.del .word")?.textContent).toBe("quick");
    expect(el.querySelector(".row.add .word")?.textContent).toBe("slow");
    expect(el.querySelector(".rendered")).toBeNull();
  });

  it("shows both versions as rendered Markdown with their labels", () => {
    const el = render("one", "two", "rendered");
    expect([...el.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Last sync", "Now"]);
    expect([...el.querySelectorAll(".md")].map((m) => m.textContent)).toEqual(["one", "two"]);
    expect(el.querySelector(".diff")).toBeNull();
  });

  it("says so when one side does not exist", () => {
    const added = render(null, "new", "rendered");
    expect(added.querySelectorAll(".md")).toHaveLength(1);
    expect(added.querySelector(".status")?.textContent).toContain("does not exist");
    const deleted = render("old", null, "source");
    expect(deleted.querySelector(".status")?.textContent).toContain("Now: the note does not exist");
    expect(deleted.querySelectorAll(".row.del")).toHaveLength(1);
  });

  it("does not call an existing empty note missing", () => {
    const el = render("", "text", "rendered");
    expect(el.querySelectorAll(".md")).toHaveLength(2);
    expect(el.querySelector(".status")).toBeNull();
  });

  it("says when there is no difference", () => {
    expect(render("", "", "source").textContent).toContain("No difference");
    const same = render("same", "same", "source");
    expect(same.querySelector(".row.add, .row.del")).toBeNull();
  });

  describe("links of the rendered mode", () => {
    const openPreview = vi.fn(async () => {});

    function links(markup: string) {
      openPreview.mockClear();
      opener.urls.length = 0;
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: OpenerService, useValue: opener },
          { provide: MarkdownService, useValue: { render: () => markup } },
          {
            provide: WorkspaceService,
            useValue: { vaultRoot: signal("/vault"), vaultFiles: signal(["My Note.md"]) },
          },
          { provide: WorkspacesService, useValue: { resolveLink: async () => undefined } },
          { provide: TabsService, useValue: { openPreview, notice: signal("") } },
        ],
      });
      const fixture = TestBed.createComponent(DiffComponent);
      fixture.componentRef.setInput("oldText", null);
      fixture.componentRef.setInput("newText", "text");
      fixture.componentRef.setInput("path", "folder/note.md");
      fixture.componentRef.setInput("mode", "rendered");
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      return (index = 0) => {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true });
        el.querySelectorAll(".md a")[index]!.dispatchEvent(event);
        return event;
      };
    }

    it("opens a relative link from the folder of the compared note", async () => {
      vi.spyOn(backend, "isFile").mockImplementation(async (p) => p === "/vault/folder/other.md");
      const click = links('<a href="other.md">x</a>');
      expect(click().defaultPrevented).toBe(true);
      await vi.waitFor(() =>
        expect(openPreview).toHaveBeenCalledWith("/vault/folder/other.md", { anchor: null }),
      );
    });

    it("opens a web link in the system browser", () => {
      const click = links('<a href="https://example.com">web</a>');
      expect(click().defaultPrevented).toBe(true);
      expect(opener.urls).toEqual(["https://example.com"]);
    });

    it("keeps the target of a wikilink through Angular's sanitizer", async () => {
      vi.spyOn(backend, "isFile").mockResolvedValue(false);
      const click = links('<a class="wikilink" data-target="My Note">label</a>');
      expect(click().defaultPrevented).toBe(true);
      await vi.waitFor(() =>
        expect(openPreview).toHaveBeenCalledWith("/vault/My Note.md", { anchor: null }),
      );
    });

    it("does not open a local file that is no note", async () => {
      const isFile = vi
        .spyOn(backend, "isFile")
        .mockImplementation(async (p) => p === "/vault/folder/setup.command");
      const openPath = vi.spyOn(backend, "openFile");
      const click = links('<a href="setup.command">x</a>');
      const handled = vi.spyOn(TestBed.inject(LinkClickService), "handle");
      expect(click().defaultPrevented).toBe(true);
      await handled.mock.results[0]!.value;
      expect(isFile).toHaveBeenCalledWith("/vault/folder/setup.command");
      expect(openPath).not.toHaveBeenCalled();
      expect(opener.urls).toEqual([]);
      expect(openPreview).not.toHaveBeenCalled();
    });

    it("does not follow a link of an unknown scheme", () => {
      const click = links('<a href="ftp://example.com/x">x</a>');
      const openPath = vi.spyOn(backend, "openFile");
      expect(click().defaultPrevented).toBe(true);
      expect(opener.urls).toEqual([]);
      expect(openPath).not.toHaveBeenCalled();
    });
  });
});
