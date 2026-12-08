// @vitest-environment jsdom
import "@angular/compiler";
import "@angular/localize/init";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import mermaid from "mermaid";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import type { MindMapNode } from "../file/backend";
import { backend } from "../file/backend";
import { resolveWikilink } from "../markdown/wikilink-resolver";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { mindMapNote, mindMapNoteStem, toMermaid } from "./mind-map-note";
import { MindMapNoteService } from "./mind-map-note.service";

const node = (
  label: string,
  path: string | null,
  children: MindMapNode[] = [],
  rootPath = "/v",
): MindMapNode => ({
  kind: path === null ? "topic" : "note",
  label,
  rootPath: path === null ? null : rootPath,
  path,
  heading: null,
  children,
});

const LABELS = [
  'say "hi"',
  "a [b] c]",
  "f(x) ((y)) {{z}}",
  "`code`",
  "```",
  "# C# #quot; #1;",
  "Über Ärger ß",
  "🎉 party",
  "",
  "<b>x</b> & %%{init: {}}%% style: #fff;",
  "two\nlines",
];

/** The labels Mermaid read, with its entity placeholders turned back. */
async function parsedLabels(source: string): Promise<string[]> {
  const diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
  const db = diagram.db as unknown as { getData(): { nodes: { label: string }[] } };
  return db.getData().nodes.map((n) => n.label);
}

describe("toMermaid (#1235)", () => {
  it("writes every node as id and quoted label, indented by level", () => {
    const tree = node("Home", "Home.md", [node("A", "a.md", [node("B", "b.md")])]);
    expect(toMermaid(tree)).toBe('mindmap\n  n0["Home"]\n    n1["A"]\n      n2["B"]');
  });

  it("parses with the Mermaid of the app whatever the labels hold", async () => {
    const tree = node(
      'topic "x"',
      null,
      LABELS.map((label) => node(label, "a.md", [node(label, "b.md")])),
    );
    await expect(mermaid.parse(toMermaid(tree))).resolves.toBeTruthy();
    expect(await parsedLabels(toMermaid(tree))).toHaveLength(1 + 2 * LABELS.length);
  });
});

describe("mindMapNote (#1235)", () => {
  const place = (files: string[], note = "/v/Home mind map.md") => ({ vault: "/v", note, files });
  const targets = (text: string) => [...text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]!);

  it("links each note once and resolves two notes of one name", () => {
    const files = ["Home.md", "Note.md", "sub/Note.md", "x/Other.md", "y/Other.md"];
    const tree = node("Home", "Home.md", [
      ...files.map((f) => node(f, f)),
      node("Home again", "Home.md"),
    ]);
    const text = mindMapNote(tree, "Notes", place(files));
    expect(text.startsWith("```mermaid\nmindmap\n")).toBe(true);
    expect(text).toContain("```\n\n## Notes\n\n- [[Home]]\n");
    expect(targets(text).map((t) => resolveWikilink(t, [...files, "Home mind map.md"]))).toEqual(
      files,
    );
  });

  it("does not let the new note take the link of a note of the same name", () => {
    const files = ["old/Home mind map.md"];
    const text = mindMapNote(node("x", files[0]!), "Notes", place(files));
    expect(targets(text)).toEqual(["old/Home mind map"]);
  });

  it("names a note of another root without a link", () => {
    const tree = node("q", null, [node("t", "d/Far_away.md", [], "/w")]);
    const text = mindMapNote(tree, "Notes", place([]));
    expect(text).toContain("## Notes\n\n- Far\\_away\n");
    expect(targets(text)).toEqual([]);
  });

  it("uses a Markdown link for a name a wikilink cannot hold", () => {
    const tree = node("c", "a b/C# (1).md");
    const text = mindMapNote(tree, "Notes", place([], "/v/in/New.md"));
    expect(text).toContain("- [C\\# (1)](../a%20b/C%23%20%281%29.md)");
  });

  it("has no section for a tree without notes", () => {
    expect(mindMapNote(node("q", null), "Notes", place([]))).not.toContain("##");
  });

  it("names the file after the topic, without what a file name cannot hold", () => {
    expect(mindMapNoteStem("tag:#project")).toBe("tag project mind map");
    expect(mindMapNoteStem("..")).toBe("Untitled mind map");
  });
});

describe("MindMapNoteService (#1235)", () => {
  /** The vault on disk: absolute path → text. */
  let files: Map<string, string>;
  const workspace = { vaultRoot: signal<string | null>("/v"), reloadTree: vi.fn() };
  const vaultOps = { newNoteFolder: vi.fn() };
  const tabs = { openInNewTab: vi.fn(), notice: signal<string | null>(null) };
  const tree = node("Home", "Home.md");
  let service: MindMapNoteService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    TestBed.resetTestingModule();
    files = new Map([["/v/Home mind map.md", "mine"]]);
    tabs.notice.set(null);
    vaultOps.newNoteFolder.mockResolvedValue("/v");
    vi.spyOn(backend, "createDir").mockResolvedValue(undefined);
    vi.spyOn(backend, "listDir").mockImplementation(async () =>
      [...files.keys()].map((path) => ({ name: path.slice(3), path, isDir: false }) as never),
    );
    vi.spyOn(backend, "listVaultFiles").mockResolvedValue(["Home.md"]);
    vi.spyOn(backend, "createFile").mockImplementation(async (path) => {
      if (files.has(path)) throw new Error("exists");
      files.set(path, "");
    });
    vi.spyOn(backend, "replaceTextFile").mockImplementation(async (path, _expected, text) => {
      files.set(path, text);
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: workspace },
        { provide: VaultOpsService, useValue: vaultOps },
        { provide: TabsService, useValue: tabs },
      ],
    });
    service = TestBed.inject(MindMapNoteService);
  });

  it("keeps an existing note, numbers the new one and opens it", async () => {
    await service.save("Home", tree);
    expect(files.get("/v/Home mind map.md")).toBe("mine");
    expect(files.get("/v/Home mind map 1.md")).toContain("- [[Home]]");
    expect(workspace.reloadTree).toHaveBeenCalled();
    expect(tabs.openInNewTab).toHaveBeenCalledWith("/v/Home mind map 1.md");
    expect(backend.createDir).not.toHaveBeenCalled();
  });

  it("creates the folder for new notes", async () => {
    vaultOps.newNoteFolder.mockResolvedValue("/v/Inbox");
    await service.save("Home", tree);
    expect(backend.createDir).toHaveBeenCalledWith("/v/Inbox");
  });

  it("shows a notice and opens nothing when the write fails", async () => {
    vi.spyOn(backend, "replaceTextFile").mockRejectedValue(new Error("disk full"));
    await service.save("Home", tree);
    expect(tabs.notice()).toContain("disk full");
    expect(tabs.openInNewTab).not.toHaveBeenCalled();
  });

  it("does not call a written note unsaved when it cannot be opened", async () => {
    tabs.openInNewTab.mockRejectedValueOnce(new Error("cannot read"));
    await service.save("Home", tree);
    expect(files.has("/v/Home mind map 1.md")).toBe(true);
    expect(tabs.notice()).toBe("cannot read");
  });
});
