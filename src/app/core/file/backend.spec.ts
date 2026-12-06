import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { backend, INDEX_EVENT } from "./backend";

describe("vault index commands", () => {
  beforeEach(() => invoke.mockReset());

  it("starts the scan for a vault root", async () => {
    invoke.mockResolvedValue(undefined);
    await backend.indexStart("/vault");
    expect(invoke).toHaveBeenCalledWith("index_start", { root: "/vault" });
  });

  it("reads the index status", async () => {
    const status = { state: "ready", done: 2, total: 2, notes: 2, error: null };
    invoke.mockResolvedValue(status);
    await expect(backend.indexStatus()).resolves.toEqual(status);
    expect(invoke).toHaveBeenCalledWith("index_status");
  });

  it("names the progress event like the Rust core", () => {
    expect(INDEX_EVENT).toBe("index-status");
  });
});

describe("write_text_file", () => {
  beforeEach(() => invoke.mockReset());

  it("passes path and content", async () => {
    invoke.mockResolvedValue(undefined);
    await backend.writeTextFile("/vault/a.md", "# a");
    expect(invoke).toHaveBeenCalledWith("write_text_file", {
      path: "/vault/a.md",
      content: "# a",
    });
  });
});

describe("read_epub", () => {
  beforeEach(() => invoke.mockReset());

  it("passes the roots and returns the bytes of the book", async () => {
    invoke.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    const bytes = await backend.readEpub("/r/a.epub", ["/r"]);
    expect(invoke).toHaveBeenCalledWith("read_epub", { path: "/r/a.epub", roots: ["/r"] });
    expect([...bytes]).toEqual([1, 2, 3]);
  });

  it("passes on the refusal of the backend", async () => {
    invoke.mockImplementation((command: string) =>
      command === "read_epub"
        ? Promise.reject("outside the open roots and the vault: /x.epub")
        : Promise.resolve(),
    );
    await expect(backend.readEpub("/x.epub", [])).rejects.toMatch("outside");
  });
});

describe("read_pdf", () => {
  beforeEach(() => invoke.mockReset());

  it("passes the roots and returns the bytes of the PDF", async () => {
    invoke.mockResolvedValue(new Uint8Array([0x25, 0x50]).buffer);
    const bytes = await backend.readPdf("/r/a.pdf", ["/r"]);
    expect(invoke).toHaveBeenCalledWith("read_pdf", { path: "/r/a.pdf", roots: ["/r"] });
    expect([...bytes]).toEqual([0x25, 0x50]);
  });

  it("accepts the bytes as a number array", async () => {
    invoke.mockResolvedValue([1, 2]);
    expect([...(await backend.readPdf("/r/a.pdf", []))]).toEqual([1, 2]);
  });

  it("passes on the refusal of the backend", async () => {
    invoke.mockImplementation((command: string) =>
      command === "read_pdf"
        ? Promise.reject("PDF too large (limit 200 MB): /r/big.pdf")
        : Promise.resolve(),
    );
    await expect(backend.readPdf("/r/big.pdf", [])).rejects.toMatch("too large");
  });
});

describe("highlight commands", () => {
  beforeEach(() => invoke.mockReset());

  const stored = {
    id: "20261202T101500Z-0a1b2c",
    kind: "epub",
    root: "Books",
    path: "a/b.epub",
    created: "2026-12-02T11:15:00+01:00",
    cfi: "epubcfi(/6/4[chap01]!/4/2)",
    url: null,
    page: null,
    prefix: null,
    suffix: null,
    quote: "a quote",
    comment: "",
  } as const;

  it("adds a highlight and returns it with its id", async () => {
    invoke.mockResolvedValue(stored);
    const highlight = {
      kind: "epub" as const,
      root: "Books",
      path: "a/b.epub",
      cfi: stored.cfi,
      quote: "a quote",
    };
    await expect(backend.addHighlight(highlight)).resolves.toEqual(stored);
    expect(invoke).toHaveBeenCalledWith("highlight_add", { highlight });
  });

  it("lists the highlights of a source, with the URL of a link or null", async () => {
    invoke.mockResolvedValue([stored]);
    await expect(backend.listHighlights("Books", "a/b.epub")).resolves.toEqual([stored]);
    expect(invoke).toHaveBeenCalledWith("highlight_list", {
      root: "Books",
      path: "a/b.epub",
      url: null,
    });
    await backend.listHighlights("Notes", "Links/a.md", "https://example.com");
    expect(invoke).toHaveBeenLastCalledWith("highlight_list", {
      root: "Notes",
      path: "Links/a.md",
      url: "https://example.com",
    });
  });

  it("gets, comments and removes a highlight by its id", async () => {
    invoke.mockResolvedValue(null);
    await expect(backend.getHighlight(stored.id)).resolves.toBeNull();
    expect(invoke).toHaveBeenCalledWith("highlight_get", { id: stored.id });
    invoke.mockResolvedValue({ ...stored, comment: "mine" });
    await expect(backend.setHighlightComment(stored.id, "mine")).resolves.toMatchObject({
      comment: "mine",
    });
    expect(invoke).toHaveBeenCalledWith("highlight_set_comment", {
      id: stored.id,
      comment: "mine",
    });
    invoke.mockResolvedValue(undefined);
    await backend.removeHighlight(stored.id);
    expect(invoke).toHaveBeenCalledWith("highlight_remove", { id: stored.id });
  });

  it("passes on the refusal of the backend", async () => {
    invoke.mockImplementation((command: string) =>
      command === "highlight_get" ? Promise.reject("not a highlight id: ../x") : Promise.resolve(),
    );
    await expect(backend.getHighlight("../x")).rejects.toMatch("not a highlight id");
  });
});

describe("skillsList", () => {
  beforeEach(() => invoke.mockReset());

  it("calls skills_list", async () => {
    invoke.mockResolvedValue([]);
    expect(await backend.skillsList()).toEqual([]);
    expect(invoke).toHaveBeenCalledWith("skills_list");
  });
});

describe("skillAgents", () => {
  beforeEach(() => invoke.mockReset());

  it("calls skill_agents", async () => {
    invoke.mockResolvedValue([]);
    expect(await backend.skillAgents()).toEqual([]);
    expect(invoke).toHaveBeenCalledWith("skill_agents");
  });
});
