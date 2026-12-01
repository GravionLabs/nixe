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
