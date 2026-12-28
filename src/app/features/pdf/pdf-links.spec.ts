// @vitest-environment jsdom
/* oxlint-disable typescript/no-explicit-any -- the spec calls private members of the components through a stand-in `this` */
import "@angular/compiler";
import { beforeEach, describe, expect, it, vi } from "vitest";

const files = new Set<string>();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: { path?: string }) => {
    if (cmd === "open_file") openPath(args.path);
    return cmd === "is_file" ? files.has(args.path ?? "") : undefined;
  }),
}));
const openPath = vi.fn();
const openUrl = vi.fn();
vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: (p: string) => openPath(p),
  openUrl: (u: string) => openUrl(u),
  revealItemInDir: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));

import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import { isPdfPath, isReaderPath } from "../../core/markdown/paths";
import { BaseComponent } from "../bases/base.component";
import { EditorComponent } from "../editor/editor.component";
import { ViewerComponent } from "../viewer/viewer.component";
import { linkClicksOf, readerTabsOf, wikilinkClick } from "../../../testing/link-click-stand";

/** A stand-in `this`: the members the code reads, and the methods of the component's prototype. */
function stand(component: any, over: Record<string, unknown> = {}) {
  const self: any = Object.create(component.prototype);
  Object.assign(self, {
    notify: { emit: vi.fn() },
    failed: { emit: vi.fn() },
    tabs: {
      openPreview: vi.fn(),
      openInNewTab: vi.fn(),
      openPinned: vi.fn(),
      openBase: vi.fn(),
      notice: { set: vi.fn() },
    },
    pdfs: { open: vi.fn(async () => null) },
    books: { open: vi.fn() },
    bases: { holds: () => false },
    doc: { path: () => "/v/note.md", wikiRoot: () => "/v" },
    session: { path: "/v/note.md" },
    workspaces: { resolveLink: vi.fn(async () => undefined) },
    workspace: {
      vaultRoot: () => "/v",
      vaultFiles: () => ["note.md", "Papers/Study.PDF"],
    },
    ops: { createNoteForLink: vi.fn(async () => null) },
    settle: vi.fn(async () => undefined),
    ...over,
  });
  self.readers = readerTabsOf(self);
  self.links = linkClicksOf(self);
  return self;
}

beforeEach(() => {
  files.clear();
  openPath.mockClear();
  openUrl.mockClear();
});

describe("isPdfPath", () => {
  it("is true for .pdf in any case, false for other files", () => {
    expect(isPdfPath("/v/a.pdf")).toBe(true);
    expect(isPdfPath("/v/a.PDF")).toBe(true);
    expect(isPdfPath("/v/a.pdf.md")).toBe(false);
    expect(isPdfPath("/v/pdf")).toBe(false);
    expect(isReaderPath("/v/a.epub")).toBe(true);
    expect(isReaderPath("/v/a.pdf")).toBe(true);
    expect(isReaderPath("/v/a.md")).toBe(false);
  });
});

/** One click on a link of the viewer or the editor. */
const surfaces = [
  {
    name: "viewer",
    component: ViewerComponent,
    error: "notify",
    markdown: async (self: any, href: string) => {
      const a = document.createElement("a");
      a.setAttribute("href", href);
      document.body.append(a);
      const event = { target: a, preventDefault: vi.fn(), metaKey: false, ctrlKey: false };
      await (ViewerComponent.prototype as any).onClick.call(self, event);
    },
    wikilink: (self: any, target: string) =>
      (ViewerComponent.prototype as any).onClick.call(self, wikilinkClick(target)),
  },
  {
    name: "editor",
    component: EditorComponent,
    error: "failed",
    markdown: (self: any, href: string) =>
      (EditorComponent.prototype as any).openLink.call(
        self,
        { kind: "markdown", target: href },
        false,
      ),
    wikilink: (self: any, target: string) =>
      (EditorComponent.prototype as any).openLink.call(self, { kind: "wikilink", target }, false),
  },
];

describe.each(surfaces)("a link to a PDF in the $name", (surface) => {
  const make = (over: Record<string, unknown> = {}) => stand(surface.component, over);
  const noSystemApp = (self: any) => {
    expect(openPath).not.toHaveBeenCalled();
    expect(self.tabs.openPreview).not.toHaveBeenCalled();
    expect(self.ops.createNoteForLink).not.toHaveBeenCalled();
  };

  it("opens the tab for a relative Markdown link", async () => {
    files.add("/v/Papers/Study.pdf");
    const self = make();
    await surface.markdown(self, "Papers/Study.pdf");
    expect(self.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.pdf");
    noSystemApp(self);
  });

  it("opens the PDF at the passage of a passage link (#829)", async () => {
    const id = "20261202T101500Z-0a1b2c";
    files.add("/v/Papers/Study.pdf");
    const markdown = make();
    await surface.markdown(markdown, `Papers/Study.pdf#highlight=${id}`);
    expect(markdown.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.pdf", { highlight: id });
    const wikilink = make();
    await surface.wikilink(wikilink, `Study.PDF#highlight=${id}`);
    expect(wikilink.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.PDF", { highlight: id });
    noSystemApp(wikilink);
  });

  it("ignores any other fragment of a PDF link", async () => {
    const self = make();
    await surface.wikilink(self, "Study.PDF#Introduction");
    expect(self.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.PDF");
  });

  it("opens the tab for a wikilink into the vault", async () => {
    const self = make();
    await surface.wikilink(self, "Study.PDF");
    expect(self.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.PDF");
    noSystemApp(self);
  });

  it("opens the tab for a wikilink with a root prefix into a further root", async () => {
    const self = make({ workspaces: { resolveLink: async () => "/papers/Study.pdf" } });
    await surface.wikilink(self, "Papers:Study.pdf");
    expect(self.pdfs.open).toHaveBeenCalledWith("/papers/Study.pdf");
    noSystemApp(self);
  });

  it("reports a missing PDF of a Markdown link", async () => {
    const self = make();
    await surface.markdown(self, "Gone.pdf");
    expect(self[surface.error].emit).toHaveBeenCalledWith("File not found: Gone.pdf");
    expect(self.pdfs.open).not.toHaveBeenCalled();
  });

  it.each([
    ["in the vault", undefined, "Gone.pdf"],
    ["in a further root", null, "Papers:Gone.pdf"],
  ])("reports a missing PDF of a wikilink %s and creates no note", async (_, hit, target) => {
    const self = make({ workspaces: { resolveLink: async () => hit } });
    await surface.wikilink(self, target);
    expect(self[surface.error].emit).toHaveBeenCalledWith(`File not found: ${target}`);
    expect(self.pdfs.open).not.toHaveBeenCalled();
    noSystemApp(self);
  });

  it("shows the error of a PDF that cannot be read", async () => {
    const self = make();
    self.pdfs.open = vi.fn(async () => {
      throw new Error("broken");
    });
    await surface.wikilink(self, "Study.PDF");
    expect(self[surface.error].emit).toHaveBeenCalledWith("broken");
  });

  it("leaves a web link to a PDF to the system browser", async () => {
    const self = make();
    await surface.markdown(self, "https://example.org/a.pdf");
    expect(openUrl).toHaveBeenCalledWith("https://example.org/a.pdf");
    expect(self.pdfs.open).not.toHaveBeenCalled();
  });

  it("keeps a web book whose URL ends in .pdf in the reader", async () => {
    const self = make();
    const url = "https://example.org/a.epub?name=a.pdf";
    await surface.markdown(self, url);
    expect(self.books.open).toHaveBeenCalledWith(url);
    expect(self.pdfs.open).not.toHaveBeenCalled();
  });
});

describe("a click on an embed of a PDF", () => {
  it("opens the tab in the viewer", async () => {
    const self = stand(ViewerComponent);
    const a = document.createElement("a");
    a.className = "wikilink embed-file";
    a.setAttribute("data-target", "Study.PDF");
    a.setAttribute("href", "#");
    document.body.append(a);
    const event = { target: a, preventDefault: vi.fn(), metaKey: false, ctrlKey: false };
    await (ViewerComponent.prototype as any).onClick.call(self, event);
    expect(self.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.PDF");
  });

  it("opens the tab in the editor, also with the size in the source text", async () => {
    const self = stand(EditorComponent);
    await (EditorComponent.prototype as any).openLink.call(
      self,
      { kind: "wikilink", target: "Study.PDF|300" },
      false,
    );
    expect(self.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.PDF");
    expect(self.ops.createNoteForLink).not.toHaveBeenCalled();
  });
});

describe("a row of a base that is a PDF", () => {
  it("opens the PDF tab, not the system app", async () => {
    const self = stand(BaseComponent);
    await (BaseComponent.prototype as any).open.call(self, "Papers/Study.PDF");
    expect(self.pdfs.open).toHaveBeenCalledWith("/v/Papers/Study.PDF");
    expect(openPath).not.toHaveBeenCalled();
    expect(self.tabs.openPreview).not.toHaveBeenCalled();
  });
});

describe("a bookmark of a PDF", () => {
  it("moves no line of the note that stays shown", async () => {
    const pendingLine = { set: vi.fn() };
    const self = stand(BookmarksService, {
      doc: { content: () => "# Page", pendingLine },
    });
    await (BookmarksService.prototype as any).open.call(
      self,
      { type: "file", path: "Study.pdf", subpath: "#Page" },
      vi.fn(),
    );
    expect(self.tabs.openPreview).toHaveBeenCalledWith("/v/Study.pdf");
    expect(pendingLine.set).not.toHaveBeenCalled();
  });
});
