// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { VaultGraph } from "../../app/core/file/backend";
import { LOG_COMMAND } from "../../app/core/log/command-log";
import { demoBaseQuery, demoBaseViews } from "./bases";
import { HOME_NOTE, NOTES, TIME, VAULT } from "./data";
import { createNixeDemo } from "./demo";
import { EXCLUDED } from "./excluded";
import { DemoVault } from "./vault";
import { FAKE_VAULT } from "../../../e2e/fake-vault";
import linksBase from "../../app/features/links/links-base.json";

beforeEach(() => {
  delete window.__demoCalls;
  delete window.__demoFailures;
});

describe("DemoVault", () => {
  const vault = () => new DemoVault(VAULT, NOTES, Date.parse(TIME));
  /** A vault without the link notes of the demo. */
  const emptyVault = () => new DemoVault(VAULT, {}, Date.parse(TIME));

  it("filters the tasks by text, folder and tag, as the core does", () => {
    const v = new DemoVault(
      VAULT,
      {
        "Work/Plan.md": "---\ntags: [job]\n---\n- [ ] Call Ann #next/soon\n- [x] call Bo\n",
        "Home.md": "- [ ] call home\n",
      },
      Date.parse(TIME),
    );
    const texts = (filter: Parameters<DemoVault["tasks"]>[0]) => v.tasks(filter).map((t) => t.text);
    expect(texts({ text: "CALL", path: "Work/" })).toEqual(["Call Ann #next/soon"]);
    expect(texts({ tags: ["next"] })).toEqual(["Call Ann #next/soon"]);
    expect(texts({ tags: ["job"], done: true })).toEqual(["Call Ann #next/soon", "call Bo"]);
  });

  it("lists a folder with a fixed modification time", () => {
    const entries = vault().listDir(VAULT);
    expect(entries.map((e) => e.name).sort()).toEqual([
      "Daily",
      "Home.md",
      "Ideas.md",
      "Links",
      "Projects",
    ]);
    expect(new Set(entries.map((e) => e.modified))).toEqual(new Set([Date.parse(TIME)]));
  });

  it("keeps the agent scripts out of the tree and the notes", () => {
    const v = vault();
    v.write(`${VAULT}/.agents/scripts/summarize.md`, "Summarize.");
    expect(v.listDir(VAULT).map((e) => e.name)).not.toContain(".agents");
    expect(v.notes().map((n) => n.path)).not.toContain(".agents/scripts/summarize.md");
    expect(v.read(`${VAULT}/.agents/scripts/summarize.md`)).toBe("Summarize.");
  });

  it("gives the same listing in two runs", () => {
    expect(vault().listDir(VAULT)).toEqual(vault().listDir(VAULT));
  });

  it("reads and writes a note in memory", () => {
    const v = vault();
    v.write(`${VAULT}/New.md`, "# New");
    expect(v.read(`${VAULT}/New.md`)).toBe("# New");
    expect(v.relativeFiles()).toContain("New.md");
    expect(() => v.read(`${VAULT}/Nope.md`)).toThrow("No such file");
  });

  it("finds the backlinks of a note with their line and context", () => {
    const links = vault().backlinks("Projects/Helix.md");
    expect(links.map((l) => l.source).sort()).toEqual(["Home.md", "Projects/Nixe.md"]);
    expect(links[0]!.context).toContain("[[Projects/Helix]]");
  });

  it("builds the mind map of a note and of a tag", () => {
    const v = vault();
    const map = v.mindMap({ note: { root: VAULT, path: "Home.md" } }, 1);
    expect(map.root.children[0]).toMatchObject({ kind: "heading", heading: "Home" });
    expect(map.root.children[0]!.children[0]).toMatchObject({ heading: "Contents" });
    expect(map.root.children.slice(1).map((n) => n.path)).toContain("Projects/Nixe.md");
    const topic = v.mindMap({ query: "tag:#project" }, 1).root;
    expect(topic).toMatchObject({ kind: "topic", path: null });
    expect(topic.children).toHaveLength(2);
    expect(() => v.mindMap({ note: { root: VAULT, path: "Nope.md" } }, 1)).toThrow("no such note");
  });

  it("resolves a link by name and by path", () => {
    const v = vault();
    expect(v.resolve("Home")).toBe("Home.md");
    expect(v.resolve("Projects/Nixe")).toBe("Projects/Nixe.md");
    expect(v.resolve("Missing")).toBeNull();
  });

  it("lists the properties with counts and types, and their values", () => {
    const v = new DemoVault(
      VAULT,
      {
        "A.md": "---\nStatus: Done\nn: 1\ntags: [x, y]\nwhen: 2026-01-02\n---\n",
        "sub/B.md": "---\nstatus: open\nn: high\ntags: [x]\n---\n",
        "sub/C.md": "---\nstatus: Done\n---\n",
      },
      Date.parse(TIME),
    );
    expect(v.properties(null)).toEqual([
      { name: "Status", count: 3, type: "text" },
      { name: "n", count: 2, type: "text" },
      { name: "tags", count: 2, type: "list" },
      { name: "when", count: 1, type: "date" },
    ]);
    expect(v.properties("sub").map((p) => p.name)).toEqual(["status", "n", "tags"]);
    expect(v.propertyValues("STATUS", null)).toEqual([
      { value: "Done", count: 2 },
      { value: "open", count: 1 },
    ]);
    expect(v.propertyValues("tags", null)[0]).toEqual({ value: "x", count: 2 });
  });

  it("answers a base with the notes and their properties", () => {
    const result = demoBaseQuery(
      vault(),
      "filters: x\nviews:\n  - type: table\n    order: [file.name, note.status, formula.f]\n",
      null,
      null,
    );
    expect(result.columns.map((c) => c.id)).toEqual(["file.name", "note.status"]);
    expect(result.rows.find((r) => r.path === "Projects/Nixe.md")?.cells).toEqual([
      { type: "text", value: "Nixe" },
      { type: "text", value: "active" },
    ]);
    expect(result.unsupported).toEqual(["filters"]);
    expect(() => demoBaseQuery(vault(), "views: [{ type: cards }]", null, null)).toThrow(
      "no table view",
    );
  });

  it("lists the views of a base and answers the chosen one, sorted by a clicked column", () => {
    const source =
      "views:\n  - { type: cards, name: C }\n  - { type: table, name: T, order: [file.name] }\n";
    expect(demoBaseViews(source)).toEqual([
      { name: "C", type: "cards" },
      { name: "T", type: "table" },
    ]);
    const names = demoBaseQuery(vault(), source, 1, {
      property: "file.name",
      direction: "DESC",
    }).rows.map((r) => String(r.cells[0]!.value));
    expect(names).toEqual([...names].sort((a, b) => b.localeCompare(a)));
    expect(() => demoBaseQuery(vault(), source, 0, null)).toThrow("no table view");
  });

  it("answers a cards view of a base with a type filter: the settings and the covers (#1322)", () => {
    const v = emptyVault();
    v.write(`${VAULT}/Emma.md`, '---\ntype: book\ncover: "#ff8800"\n---\n');
    v.write(`${VAULT}/Plain.md`, "---\ntype: book\n---\n");
    const result = demoBaseQuery(
      v,
      'filters: type == "book"\nviews:\n  - { type: cards, image: note.cover, cardSize: 160 }\n',
      0,
      null,
    );
    expect(result.cards).toEqual({
      image: true,
      imageFit: "cover",
      imageAspectRatio: 1,
      cardSize: 160,
    });
    expect(result.rows.map((r) => r.cover)).toEqual([{ type: "color", value: "#ff8800" }, null]);
  });

  it("answers a list view with its settings, grouped by a property (#2144)", () => {
    const v = emptyVault();
    v.write(`${VAULT}/Emma.md`, "---\nstatus: open\n---\n");
    v.write(`${VAULT}/Dune.md`, "---\nstatus: done\n---\n");
    v.write(`${VAULT}/Plain.md`, "Text\n");
    const result = demoBaseQuery(
      v,
      "views:\n  - { type: list, markers: number, groupBy: { property: status } }\n",
      null,
      null,
    );
    expect(result.list).toEqual({ markers: "number", indentProperties: false, separator: "," });
    expect(result.cards).toBeNull();
    expect(result.rows.map((r) => r.path)).toEqual(["Dune.md", "Emma.md", "Plain.md"]);
    expect(result.grouping?.groups.map((g) => [g.value.value, g.rows])).toEqual([
      ["done", 1],
      ["open", 1],
      [null, 1],
    ]);
  });

  it("finds the notes by a property and its value, as the index (#826)", () => {
    const v = emptyVault();
    v.write(
      `${VAULT}/Emma highlights.md`,
      '---\ntype: highlights\nhighlights_of: "Books:Emma.epub"\n---\n',
    );
    v.write(`${VAULT}/Other.md`, "---\nhighlights_of: [Books:Other.epub]\n---\n");
    v.write(`${VAULT}/Plain.md`, "No frontmatter\n");
    expect(v.notesByProperty("highlights_of", "books:emma.epub")).toEqual([
      { path: "Emma highlights.md", title: "Emma highlights", value: "Books:Emma.epub" },
    ]);
    expect(v.notesByProperty("HIGHLIGHTS_OF", "Books:Other.epub").map((m) => m.path)).toEqual([
      "Other.md",
    ]);
    expect(v.notesByProperty("highlights_of", null).map((m) => m.path)).toEqual([
      "Emma highlights.md",
      "Other.md",
    ]);
    expect(v.notesByProperty("missing", null)).toEqual([]);
  });

  it("lists the folders below a folder, without the hidden ones", () => {
    const v = vault();
    v.makeDir(`${v.root}/Links/Recipes`);
    v.makeDir(`${v.root}/Links/.archive`);
    expect(v.listFolders(`${v.root}/Links`)).toContain("Recipes");
    expect(v.listFolders(`${v.root}/Links`)).not.toContain(".archive");
  });

  it("saves a link note once and finds it again", () => {
    const v = emptyVault();
    const first = v.clipLink("https://example.com/new", "Links/Recipes", ["food"], "Soup");
    expect(first).toEqual({ path: `${v.root}/Links/Recipes/example.com-new.md`, created: true });
    expect(v.clipLink("https://example.com/new", "Links", [], null)).toEqual({
      path: first.path,
      created: false,
    });
    const row = demoBaseQuery(v, JSON.stringify(linksBase), null, null).rows[0]!;
    expect(row.path).toBe("Links/Recipes/example.com-new.md");
  });

  it("answers the base of the Links view with the link notes only", () => {
    const v = emptyVault();
    v.write(
      `${v.root}/Links/A.md`,
      "---\ntype: link\nstatus: unread\nimage: https://example.com/a.png\n---\n",
    );
    const result = demoBaseQuery(v, JSON.stringify(linksBase), null, null);
    expect(result.rows.map((r) => r.path)).toEqual(["Links/A.md"]);
    expect(result.rows[0]!.cover).toEqual({ type: "url", value: "https://example.com/a.png" });
    expect(result.unsupported).toEqual([]);
  });

  it("lists the link notes with reader text", () => {
    const v = vault();
    v.write(`${v.root}/Links/Full.md`, "---\ntype: link\n---\n\n## Archive\n\ntext\n");
    v.write(`${v.root}/Links/Empty.md`, "---\ntype: link\n---\n\n## Archive\n");
    v.write(`${v.root}/Other.md`, "## Archive\n\ntext\n");
    // The demo note Plain text lasts has reader text to highlight (#827).
    expect(v.linkReaderNotes()).toEqual(["Links/Full.md", "Links/Reading/Plain text lasts.md"]);
  });

  it("searches the text and marks the match", () => {
    const hits = vault().search("backlinks");
    expect(hits.map((h) => h.path)).toEqual(["Ideas.md"]);
    expect(hits[0]!.snippets[0]!.text).toContain("\u0001Backlinks\u0002");
    expect(vault().search("  ")).toEqual([]);
  });
});

describe("the demo backend of Nixe", () => {
  it("starts the app in the demo vault", async () => {
    const { backend } = createNixeDemo();
    const settings = await backend.invoke<string>("read_app_settings");
    expect(JSON.parse(settings).lastFolder).toBe(VAULT);
    expect(await backend.invoke("is_dir", { path: VAULT })).toBe(true);
  });

  it("answers the file tree, the index status and the side panels", async () => {
    const { backend } = createNixeDemo();
    const entries = await backend.invoke<{ name: string }[]>("list_dir", { path: VAULT });
    expect(entries).toHaveLength(5);
    expect(await backend.invoke("index_status")).toMatchObject({
      state: "ready",
      total: Object.keys(NOTES).length,
    });
    expect(await backend.invoke<unknown[]>("backlinks", { path: "Ideas.md" })).not.toHaveLength(0);
    expect(await backend.invoke<unknown[]>("tags")).not.toHaveLength(0);
    expect(await backend.invoke<unknown[]>("properties")).not.toHaveLength(0);
    expect(await backend.invoke<unknown[]>("search_notes", { query: "demo" })).not.toHaveLength(0);
  });

  it("answers the graph of the vault and the notes a query matches", async () => {
    const { backend } = createNixeDemo();
    await backend.invoke("write_text_file", {
      path: `${VAULT}/Graph.md`,
      content: "[[Ideas]] [[Ideas|again]] [[Graph]] [[Nowhere]] #graphed",
    });
    const roots = [{ name: "Notes", path: VAULT }];
    const graph = await backend.invoke<VaultGraph>("vault_graph", { roots });
    expect(graph.roots).toEqual(roots);
    const at = graph.nodes.findIndex((n) => n.path === "Graph.md");
    expect(graph.nodes[at]).toMatchObject({ root: 0, kind: "note", tags: ["graphed"] });
    expect(
      graph.edges.filter(([source]) => source === at).map(([, target]) => graph.nodes[target]),
    ).toEqual([
      expect.objectContaining({ path: "Ideas.md", kind: "note" }),
      { root: 0, path: null, title: "Nowhere", kind: "unresolved", tags: [] },
    ]);
    expect(await backend.invoke("graph_matches", { roots, query: "tag:#graphed" })).toEqual([
      { root: 0, path: "Graph.md" },
    ]);
    expect(await backend.invoke("graph_matches", { roots, query: " " })).toEqual([]);
    expect(window.__demoFailures).toBeUndefined();
  });

  it("answers the commands the editor asks for on start", async () => {
    const { backend } = createNixeDemo();
    expect(await backend.invoke("conflict_pair", { path: HOME_NOTE })).toBeNull();
    expect(window.__demoFailures).toBeUndefined();
  });

  it("writes a note and reads it back", async () => {
    const { backend } = createNixeDemo();
    await backend.invoke("write_text_file", { path: HOME_NOTE, content: "# Changed" });
    expect(await backend.invoke("read_text_file", { path: HOME_NOTE })).toBe("# Changed");
  });

  it("answers read_epub for a book in the vault or a root and refuses the rest", async () => {
    const { backend } = createNixeDemo();
    const bytes = await backend.invoke<number[]>("read_epub", {
      path: `${VAULT}/Books/a.epub`,
      roots: [],
    });
    expect(bytes.slice(0, 2)).toEqual([0x50, 0x4b]);
    // The demo reader shows the book of the fixtures (#487).
    expect(bytes).toEqual([...readFileSync("fixtures/books/sample.epub")]);
    await backend.invoke("read_epub", { path: "/other/b.EPUB", roots: ["/other/"] });
    await expect(
      backend.invoke("read_epub", { path: "/elsewhere/c.epub", roots: [VAULT] }),
    ).rejects.toMatch("outside");
    await expect(
      backend.invoke("read_epub", { path: `${VAULT}/Home.md`, roots: [] }),
    ).rejects.toMatch("not an EPUB");
  });

  it("answers read_pdf for a PDF in the vault or a root and refuses the rest", async () => {
    const { backend } = createNixeDemo();
    const bytes = await backend.invoke<number[]>("read_pdf", {
      path: `${VAULT}/assets/doc.pdf`,
      roots: [],
    });
    // The demo returns the sample PDF of the fixtures (#831).
    expect(bytes).toEqual([...readFileSync("fixtures/vault/assets/doc.pdf")]);
    expect(String.fromCharCode(...bytes.slice(0, 5))).toBe("%PDF-");
    await backend.invoke("read_pdf", { path: "/other/b.PDF", roots: ["/other/"] });
    await expect(
      backend.invoke("read_pdf", { path: "/elsewhere/c.pdf", roots: [VAULT] }),
    ).rejects.toMatch("outside");
    await expect(
      backend.invoke("read_pdf", { path: `${VAULT}/Home.md`, roots: [] }),
    ).rejects.toMatch("not a PDF");
  });

  it("the e2e fake vault answers read_pdf with the sample PDF of the fixtures", () => {
    expect(FAKE_VAULT["read_pdf"]).toEqual([...readFileSync("fixtures/vault/assets/doc.pdf")]);
  });

  it("fails a command it does not know and names it", async () => {
    const { backend } = createNixeDemo();
    await expect(backend.invoke("brand_new_command")).rejects.toThrow("brand_new_command");
    expect(window.__demoFailures).toEqual(["brand_new_command"]);
  });
});

/** The commands the app invokes in the typed wrappers of the Rust core: `invoke<T>("name", …)`, also of a plugin. */
function commandsOf(file: string): string[] {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const found = [
    ...source.matchAll(/\binvoke(?:<.*?>)?\(\s*"((?:plugin:[a-z-]+\|)?[a-zA-Z0-9_]+)"/g),
  ].map((m) => m[1]!);
  // Every call of `invoke` must have given a name: a type that the pattern cannot read fails here.
  const calls = [...source.matchAll(/\binvoke\s*[<(]/g)].length;
  expect(found, `${file}: a call of invoke has no readable command name`).toHaveLength(calls);
  return found;
}

describe("the commands of the app", () => {
  const app = [
    ...commandsOf("../../app/core/file/backend-vault.ts"),
    ...commandsOf("../../app/core/file/backend-index.ts"),
    ...commandsOf("../../app/core/file/backend-review.ts"),
    ...commandsOf("../../app/core/file/backend-git.ts"),
    ...commandsOf("../../app/core/file/backend-app.ts"),
    ...commandsOf("../../app/core/terminal/terminal-backend.ts"),
  ];
  const answered = new Set(createNixeDemo().backend.commands());

  it("finds the commands of the wrappers", () => {
    expect(app.length).toBeGreaterThan(100);
    expect(app).toContain("git_vault_status");
    expect(app).toContain("terminal_open");
    expect(app).toContain("workspace_add_root");
  });

  it("answers the command that loggedInvoke sends for a failed command (#542)", () => {
    expect(answered.has(LOG_COMMAND)).toBe(true);
  });

  it("keeps the collection colors that are set", async () => {
    const { backend } = createNixeDemo();
    await backend.invoke("set_link_color", { collection: "Recipes", color: "teal" });
    await backend.invoke("set_link_color", { collection: "Reading", color: null });
    await expect(backend.invoke("link_colors")).resolves.toEqual({ Recipes: "teal" });
  });

  it("answers every command or lists it as excluded with a reason", () => {
    const missing = app.filter((c) => !answered.has(c) && !(c in EXCLUDED));
    expect(
      missing,
      `answer these in demo.ts or list them in excluded.ts: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("lists no command that is answered or that the app no longer has", () => {
    for (const [command, reason] of Object.entries(EXCLUDED)) {
      expect(app, `${command} is not a command of the app`).toContain(command);
      expect(answered.has(command), `${command} is answered and excluded`).toBe(false);
      expect(reason.trim(), `${command} has no reason`).not.toBe("");
    }
  });

  it("fails an excluded command with its name", async () => {
    const { backend } = createNixeDemo();
    await expect(backend.invoke("trash_path", { path: "a" })).rejects.toThrow("trash_path");
  });
});
