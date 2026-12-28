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

import { isEpubPath, isRemoteEpubUrl } from "../../core/markdown/paths";
import { EditorComponent } from "../editor/editor.component";
import { ViewerComponent } from "../viewer/viewer.component";
import { linkClicksOf, readerTabsOf, wikilinkClick } from "../../../testing/link-click-stand";

describe("isEpubPath", () => {
  it("is true for .epub in any case, false for other files", () => {
    expect(isEpubPath("/v/Books/A.epub")).toBe(true);
    expect(isEpubPath("/v/Books/A.EPUB")).toBe(true);
    expect(isEpubPath("/v/Books/A.pdf")).toBe(false);
    expect(isEpubPath("/v/Books/epub")).toBe(false);
  });
});

describe("isRemoteEpubUrl", () => {
  it("is true for an https URL whose path ends in .epub, query and fragment aside", () => {
    expect(isRemoteEpubUrl("https://example.org/b/Book.epub")).toBe(true);
    expect(isRemoteEpubUrl("https://example.org/b/Book.EPUB?dl=1#x")).toBe(true);
    expect(isRemoteEpubUrl("http://example.org/Book.epub")).toBe(false);
    expect(isRemoteEpubUrl("https://example.org/page?file=Book.epub")).toBe(false);
    expect(isRemoteEpubUrl("https://example.org/Book.pdf")).toBe(false);
    expect(isRemoteEpubUrl("ftp://example.org/Book.epub")).toBe(false);
    expect(isRemoteEpubUrl("not a url")).toBe(false);
  });
});

/** A stand-in `this`: the members the code reads, and the methods of the component's prototype. */
function stand(over: Record<string, unknown> = {}, component: any = ViewerComponent) {
  const self: any = Object.create(component.prototype);
  Object.assign(self, {
    notify: { emit: vi.fn() },
    failed: { emit: vi.fn() },
    books: { open: vi.fn(async () => undefined) },
    tabs: { openPreview: vi.fn(), openInNewTab: vi.fn() },
    bases: { holds: () => false },
    doc: { path: () => "/v/note.md", wikiRoot: () => "/v" },
    session: { path: "/v/note.md" },
    workspaces: { resolveLink: vi.fn(async () => undefined) },
    workspace: {
      vaultRoot: () => "/v",
      vaultFiles: () => ["note.md", "Books/Title.epub", "x.pdf"],
    },
    ops: { createNoteForLink: vi.fn(async () => null) },
    settle: vi.fn(async () => undefined),
    ...over,
  });
  self.readers = readerTabsOf(self);
  self.links = linkClicksOf(self);
  return self;
}

async function click(self: any, href: string): Promise<void> {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  document.body.append(a);
  const event = { target: a, preventDefault: vi.fn(), metaKey: false, ctrlKey: false };
  await (ViewerComponent.prototype as any).onClick.call(self, event);
}

beforeEach(() => {
  files.clear();
  openPath.mockClear();
  openUrl.mockClear();
});

describe("a link to an .epub in the viewer", () => {
  it("opens the reader for a relative Markdown link", async () => {
    files.add("/v/Books/Title.epub");
    const self = stand();
    await click(self, "Books/Title.epub");
    expect(self.books.open).toHaveBeenCalledWith("/v/Books/Title.epub");
    expect(openPath).not.toHaveBeenCalled();
  });

  it("says the file is not found for a missing book, as for a note", async () => {
    const self = stand();
    await click(self, "Books/Gone.epub");
    expect(self.notify.emit).toHaveBeenCalledWith("File not found: Books/Gone.epub");
    expect(self.books.open).not.toHaveBeenCalled();
  });

  it("still opens other files in the system app", async () => {
    files.add("/v/x.zip");
    const self = stand();
    await click(self, "x.zip");
    expect(openPath).toHaveBeenCalledWith("/v/x.zip");
    expect(self.books.open).not.toHaveBeenCalled();
  });

  it("opens the reader for a wikilink with a root prefix", async () => {
    const self = stand();
    self.workspaces.resolveLink = vi.fn(async () => "/books/Title.epub");
    await (ViewerComponent.prototype as any).onClick.call(self, wikilinkClick("Books:Title.epub"));
    expect(self.books.open).toHaveBeenCalledWith("/books/Title.epub");
    expect(self.tabs.openPreview).not.toHaveBeenCalled();
  });

  it("opens the reader for a wikilink into the vault", async () => {
    const self = stand();
    await (ViewerComponent.prototype as any).onClick.call(self, wikilinkClick("Title.epub"));
    expect(self.books.open).toHaveBeenCalledWith("/v/Books/Title.epub");
  });

  it("reports a missing book of a wikilink and creates no note", async () => {
    const self = stand();
    self.workspaces.resolveLink = vi.fn(async () => null);
    await (ViewerComponent.prototype as any).onClick.call(self, wikilinkClick("Books:Gone.epub"));
    await (ViewerComponent.prototype as any).onClick.call(
      stand({
        workspaces: { resolveLink: async () => undefined },
        ops: self.ops,
        notify: self.notify,
      }),
      wikilinkClick("Gone.epub"),
    );
    expect(self.notify.emit).toHaveBeenCalledTimes(2);
    expect(self.notify.emit).toHaveBeenCalledWith("File not found: Gone.epub");
    expect(self.ops.createNoteForLink).not.toHaveBeenCalled();
  });

  it("shows the error of a book that cannot be read", async () => {
    const self = stand();
    self.books.open = vi.fn(async () => {
      throw new Error("broken");
    });
    files.add("/v/Books/Title.epub");
    await click(self, "Books/Title.epub");
    expect(self.notify.emit).toHaveBeenCalledWith("broken");
  });
});

describe("a link to an https .epub", () => {
  it("opens the book in the reader instead of the browser (viewer)", async () => {
    const self = stand();
    await click(self, "https://example.org/Book.epub");
    expect(self.books.open).toHaveBeenCalledWith("https://example.org/Book.epub");
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("leaves other web links to the browser (viewer)", async () => {
    const self = stand();
    await click(self, "https://example.org/page");
    expect(self.books.open).not.toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledWith("https://example.org/page");
  });

  it("shows the refusal of the download (viewer)", async () => {
    const self = stand();
    self.books.open = vi.fn(async () => {
      throw "book too large";
    });
    await click(self, "https://example.org/Book.epub");
    expect(self.notify.emit).toHaveBeenCalledWith("book too large");
  });

  it("opens the book in the reader (editor)", async () => {
    const self = stand({}, EditorComponent);
    await (EditorComponent.prototype as any).openLink.call(
      self,
      { kind: "link", target: "https://example.org/Book.epub" },
      false,
    );
    expect(self.books.open).toHaveBeenCalledWith("https://example.org/Book.epub");
    expect(openUrl).not.toHaveBeenCalled();
  });
});

describe("a link to an .epub in the editor", () => {
  const proto = EditorComponent.prototype as any;

  it("opens the reader for a Markdown link and a wikilink", async () => {
    files.add("/v/Books/Title.epub");
    const self = stand({}, EditorComponent);
    await proto.openLink.call(self, { kind: "link", target: "Books/Title.epub" }, false);
    expect(self.books.open).toHaveBeenCalledWith("/v/Books/Title.epub");

    const wiki = stand({}, EditorComponent);
    wiki.workspaces.resolveLink = vi.fn(async () => "/books/Title.epub");
    await proto.openLink.call(wiki, { kind: "wikilink", target: "Books:Title.epub" }, false);
    expect(wiki.books.open).toHaveBeenCalledWith("/books/Title.epub");
  });

  it("reports a missing book", async () => {
    const self = stand({}, EditorComponent);
    await proto.openLink.call(self, { kind: "link", target: "Books/Gone.epub" }, false);
    expect(self.failed.emit).toHaveBeenCalledWith("File not found: Books/Gone.epub");
  });
});

describe("a passage link to an .epub (#825)", () => {
  const id = "20261202T101500Z-0a1b2c";
  const proto = EditorComponent.prototype as any;
  const viewerProto = ViewerComponent.prototype as any;

  it("carries the highlight of a Markdown link, also for a path with spaces (viewer)", async () => {
    files.add("/v/My Books/Title.epub");
    const self = stand();
    await click(self, `My%20Books/Title.epub#highlight=${id}`);
    expect(self.books.open).toHaveBeenCalledWith("/v/My Books/Title.epub", { highlight: id });
  });

  it("carries the highlight of a wikilink into another root (viewer)", async () => {
    const self = stand();
    self.workspaces.resolveLink = vi.fn(async () => "/books/My Title.epub");
    await viewerProto.onClick.call(self, wikilinkClick(`Books:My Title.epub#highlight=${id}`));
    expect(self.books.open).toHaveBeenCalledWith("/books/My Title.epub", { highlight: id });
  });

  it("carries the highlight of a wikilink into the vault (viewer)", async () => {
    const self = stand();
    await viewerProto.onClick.call(self, wikilinkClick(`Title.epub#highlight=${id}`));
    expect(self.books.open).toHaveBeenCalledWith("/v/Books/Title.epub", { highlight: id });
  });

  it("treats other fragments as no highlight (viewer)", async () => {
    files.add("/v/Books/Title.epub");
    const self = stand();
    await click(self, "Books/Title.epub#chapter-1");
    expect(self.books.open).toHaveBeenCalledWith("/v/Books/Title.epub");
  });

  it("creates no note for a wikilink to a missing book with a highlight (viewer)", async () => {
    const self = stand();
    await viewerProto.onClick.call(self, wikilinkClick(`Gone.epub#highlight=${id}`));
    expect(self.ops.createNoteForLink).not.toHaveBeenCalled();
    expect(self.books.open).not.toHaveBeenCalled();
  });

  it("carries the highlight of a Markdown link and of both wikilinks (editor)", async () => {
    files.add("/v/My Books/Title.epub");
    const md = stand({}, EditorComponent);
    await proto.openLink.call(
      md,
      { kind: "link", target: `My%20Books/Title.epub#highlight=${id}` },
      false,
    );
    expect(md.books.open).toHaveBeenCalledWith("/v/My Books/Title.epub", { highlight: id });

    const other = stand({}, EditorComponent);
    other.workspaces.resolveLink = vi.fn(async () => "/books/Title.epub");
    await proto.openLink.call(
      other,
      { kind: "wikilink", target: `Books:Title.epub#highlight=${id}` },
      false,
    );
    expect(other.books.open).toHaveBeenCalledWith("/books/Title.epub", { highlight: id });

    const vault = stand({}, EditorComponent);
    await proto.openLink.call(
      vault,
      { kind: "wikilink", target: `Title.epub#highlight=${id}` },
      false,
    );
    expect(vault.books.open).toHaveBeenCalledWith("/v/Books/Title.epub", { highlight: id });
    expect(vault.ops.createNoteForLink).not.toHaveBeenCalled();
  });
});
