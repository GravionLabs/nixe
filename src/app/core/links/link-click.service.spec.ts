// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { OpenerFake } from "../../../testing/dialog-fake";
import { OpenerService } from "../dialog/opener.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { LinkClickService, type LinkClickContext } from "./link-click.service";
import { keepWikiTargets, wikiTargetOf } from "./link-targets";

const tabs = { openPreview: vi.fn(async () => {}), openInNewTab: vi.fn(async () => {}) };
const ops = { createNoteForLink: vi.fn(async () => {}) };

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

let opener: OpenerFake;

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  opener = new OpenerFake();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: OpenerService, useValue: opener },
      { provide: DocumentService, useValue: { wikiRoot: () => null } },
      { provide: TabsService, useValue: tabs },
      { provide: VaultOpsService, useValue: ops },
      {
        provide: WorkspaceService,
        useValue: { vaultRoot: signal("/v"), vaultFiles: signal([]) },
      },
      { provide: WorkspacesService, useValue: { resolveLink: async () => undefined } },
    ],
  });
});

async function click(markup: string, context: Partial<LinkClickContext> = {}, init = {}) {
  const root = document.createElement("div");
  root.className = "md";
  root.innerHTML = markup;
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
  const notify = vi.fn();
  let done: Promise<void> = Promise.resolve();
  root.addEventListener("click", (e) => {
    done = TestBed.inject(LinkClickService).handle(e, { from: "/v/a.md", notify, ...context });
  });
  root.querySelector("a, p")!.dispatchEvent(event);
  await done;
  return { event, notify, root };
}

describe("LinkClickService", () => {
  it("leaves a click beside a link alone", async () => {
    const { event } = await click("<p>text</p>");
    expect(event.defaultPrevented).toBe(false);
  });

  it("reports a relative link to a file that is not there", async () => {
    vi.spyOn(backend, "isFile").mockResolvedValue(false);
    const { notify } = await click('<a href="gone.md">x</a>');
    expect(notify).toHaveBeenCalledWith("File not found: gone.md");
  });

  it("opens a note of another folder, at its heading", async () => {
    TestBed.inject(WorkspaceService).vaultFiles = signal(["a.md", "x/New.md"]) as never;
    vi.spyOn(backend, "isFile").mockImplementation(async (p) => p === "/v/x/New.md");
    const { notify } = await click('<a href="New.md#part">x</a>');
    expect(tabs.openPreview).toHaveBeenCalledWith("/v/x/New.md", { anchor: "part" });
    expect(notify).not.toHaveBeenCalled();
  });

  it("searches the vault for no file: URL", async () => {
    TestBed.inject(WorkspaceService).vaultFiles = signal(["tmp/b.md"]) as never;
    vi.spyOn(backend, "isFile").mockImplementation(async (p) => p === "/v/tmp/b.md");
    const { notify } = await click('<a href="file:///tmp/b.md">x</a>');
    expect(notify).toHaveBeenCalledWith("File not found: /tmp/b.md");
  });

  it("opens no relative link without a file it is relative to", async () => {
    const isFile = vi.spyOn(backend, "isFile");
    const { event } = await click('<a href="other.md">x</a>', { from: null });
    expect(event.defaultPrevented).toBe(true);
    expect(isFile).not.toHaveBeenCalled();
  });

  it("opens a note in a new tab with Ctrl", async () => {
    vi.spyOn(backend, "isFile").mockResolvedValue(true);
    await click('<a href="other.md#part">x</a>', {}, { ctrlKey: true });
    expect(tabs.openInNewTab).toHaveBeenCalledWith("/v/other.md", { anchor: "part" });
  });

  it("creates the note of a missing wikilink only where the place asks for it", async () => {
    const link = '<a class="wikilink" data-target="New">New</a>';
    await click(link);
    expect(ops.createNoteForLink).not.toHaveBeenCalled();
    await click(link, { readingView: true });
    expect(ops.createNoteForLink).toHaveBeenCalledWith("New", "/v/a.md");
  });

  it("shows why a missing note could not be created", async () => {
    ops.createNoteForLink.mockRejectedValueOnce(new Error("The path is outside the vault"));
    const link = '<a class="wikilink" data-target="../New">x</a>';
    const { notify } = await click(link, { readingView: true });
    expect(ops.createNoteForLink).toHaveBeenCalledWith("../New", "/v/a.md");
    expect(notify).toHaveBeenCalledWith("The path is outside the vault");
  });

  it.each([
    ['<a href="setup.command">x</a>'],
    ['<a href="file:///tmp/setup.command">x</a>'],
    ['<a class="wikilink" data-target="setup.command">x</a>'],
  ])("hands %s to the system only in the reading view", async (link) => {
    vi.spyOn(backend, "isFile").mockImplementation(async (p) => p.endsWith("setup.command"));
    const openPath = vi.spyOn(backend, "openFile").mockResolvedValue();
    TestBed.inject(WorkspaceService).vaultFiles = signal(["setup.command"]) as never;
    await click(link);
    expect(openPath).not.toHaveBeenCalled();
    expect(opener.urls).toEqual([]);
    expect(tabs.openPreview).not.toHaveBeenCalled();
    await click(link, { readingView: true });
    expect(openPath).toHaveBeenCalledWith(expect.stringContaining("setup.command"));
  });

  it("leaves a web book to the system browser outside the reading view", async () => {
    await click('<a href="https://example.com/b.epub">x</a>');
    expect(opener.urls).toEqual(["https://example.com/b.epub"]);
  });

  it("reports an opener that fails", async () => {
    vi.spyOn(opener, "openUrl").mockRejectedValueOnce(new Error("denied"));
    const { notify } = await click('<a href="https://example.com">x</a>');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("denied"));
  });
});

describe("keepWikiTargets", () => {
  const link = (html: string) => {
    const el = document.createElement("div");
    el.innerHTML = html;
    return el.querySelector("a")!;
  };

  it("keeps the target of a wikilink without data-target", () => {
    const kept = link(keepWikiTargets('<a class="wikilink" data-target="Ä b#c">x</a>'));
    kept.removeAttribute("data-target");
    expect(wikiTargetOf(kept)).toBe("Ä b#c");
  });

  it("gives no target for another link", () => {
    expect(wikiTargetOf(link(keepWikiTargets('<a href="nixe-wiki:a">x</a>')))).toBeNull();
    expect(wikiTargetOf(link('<a class="wikilink" href="#">x</a>'))).toBeNull();
  });
});
