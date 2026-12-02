// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { TIME } from "./data";
import { createNixeDemo } from "./demo";
import { DemoHighlights } from "./highlights";

const store = () => new DemoHighlights(Date.parse(TIME));

describe("DemoHighlights", () => {
  it("adds, gets, comments and removes a highlight", () => {
    const s = store();
    const h = s.add({
      kind: "epub",
      root: "Books",
      path: "a.epub",
      cfi: "epubcfi(/6/4!/4/2)",
      url: "ignored",
      quote: "\nline one\nline two\n",
      comment: "a\r\nb",
    });
    expect(h.id).toMatch(/^\d{8}T\d{6}Z-[0-9a-f]{6}$/);
    expect(h).toMatchObject({ quote: "line one\nline two", comment: "a\nb", url: null });
    expect(s.get(h.id)).toEqual(h);
    expect(s.setComment(h.id, "new").comment).toBe("new");
    s.remove(h.id);
    expect(s.get(h.id)).toBeNull();
    expect(() => s.remove(h.id)).toThrow("no highlight");
  });

  it("refuses a highlight without its anchor, quote or source and an id of another shape", () => {
    const s = store();
    const base = { root: "P", path: "a.pdf", quote: "q" };
    expect(() => s.add({ ...base, kind: "pdf", page: 0 })).toThrow("anchor");
    expect(() => s.add({ ...base, kind: "link", url: " " })).toThrow("anchor");
    expect(() => s.add({ ...base, kind: "epub" })).toThrow("anchor");
    expect(() => s.add({ ...base, kind: "pdf", page: 1, quote: " " })).toThrow("quote");
    expect(() => s.add({ ...base, kind: "pdf", page: 1, path: "" })).toThrow("source");
    expect(() => s.get("../x")).toThrow("not a highlight id");
  });

  it("lists by source and finds a link by its URL after a move", () => {
    const s = store();
    const url = "https://example.com/a";
    const old = s.add({ kind: "link", root: "Notes", path: "Links/Old.md", url, quote: "q" });
    const now = s.add({ kind: "link", root: "Notes", path: "Links/New.md", url, quote: "q" });
    s.add({ kind: "link", root: "Notes", path: "Links/X.md", url: "https://x", quote: "q" });
    expect(s.list("Notes", "Links/New.md", null)).toEqual([now]);
    expect(s.list("Notes", "Links/New.md", url)).toEqual([old, now]);
  });

  it("is answered by the demo backend", async () => {
    const { backend } = createNixeDemo();
    const h = (await backend.invoke("highlight_add", {
      highlight: { kind: "pdf", root: "Notes", path: "assets/doc.pdf", page: 2, quote: "q" },
    })) as { id: string };
    await expect(
      backend.invoke("highlight_list", { root: "Notes", path: "assets/doc.pdf", url: null }),
    ).resolves.toHaveLength(1);
    await expect(
      backend.invoke("highlight_set_comment", { id: h.id, comment: "c" }),
    ).resolves.toMatchObject({ comment: "c" });
    await expect(backend.invoke("highlight_get", { id: h.id })).resolves.toMatchObject({
      page: 2,
    });
    await backend.invoke("highlight_remove", { id: h.id });
    await expect(backend.invoke("highlight_get", { id: h.id })).resolves.toBeNull();
  });
});
