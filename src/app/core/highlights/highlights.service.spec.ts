import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import type { Highlight } from "../file/backend";
import { backend } from "../file/backend";
import { HighlightsService, toNewHighlight } from "./highlights.service";

const stored: Highlight = {
  id: "20261202T101500Z-0a1b2c",
  kind: "epub",
  root: "Books",
  path: "Novels/Emma.epub",
  created: "2026-12-02T11:15:00+01:00",
  cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
  url: null,
  page: null,
  prefix: null,
  suffix: null,
  quote: "Emma",
  comment: "Mine",
};

describe("HighlightsService", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lists the highlights of a source; a failure is shown and gives none", async () => {
    const service = new HighlightsService();
    const list = vi.spyOn(backend, "listHighlights").mockResolvedValue([stored]);
    expect(await service.list("Books", "Novels/Emma.epub")).toEqual([stored]);
    expect(list).toHaveBeenCalledWith("Books", "Novels/Emma.epub", null);

    list.mockRejectedValue("disk gone");
    expect(await service.list("Books", "Novels/Emma.epub")).toEqual([]);
    expect(service.notice()).toEqual({ text: "Highlights not loaded: disk gone", error: true });
  });

  it("resolves an id to the highlight and the kind of its source (#825)", async () => {
    const service = new HighlightsService();
    const get = vi.spyOn(backend, "getHighlight").mockResolvedValue(stored);
    expect(await service.resolve(stored.id)).toEqual({ kind: "epub", highlight: stored });
    expect(get).toHaveBeenCalledWith(stored.id);

    get.mockResolvedValue({ ...stored, kind: "pdf" });
    expect((await service.resolve(stored.id))?.kind).toBe("pdf");

    get.mockResolvedValue(null);
    expect(await service.resolve(stored.id)).toBeNull();
    expect(service.notice()).toBeNull();

    get.mockRejectedValue("disk gone");
    expect(await service.resolve(stored.id)).toBeNull();
    expect(service.notice()).toEqual({ text: "Highlight not loaded: disk gone", error: true });
  });

  it("adds a highlight; a failed write gives null and a message", async () => {
    const service = new HighlightsService();
    const add = vi.spyOn(backend, "addHighlight").mockResolvedValue(stored);
    const input = toNewHighlight(stored);
    expect(await service.add(input)).toEqual(stored);
    expect(add).toHaveBeenCalledWith(input);
    expect(service.notice()).toBeNull();

    add.mockRejectedValue("read-only");
    expect(await service.add(input)).toBeNull();
    expect(service.notice()).toEqual({ text: "Highlight not saved: read-only", error: true });
  });

  it("replaces a comment; a failed write gives null and a message", async () => {
    const service = new HighlightsService();
    const set = vi.spyOn(backend, "setHighlightComment").mockResolvedValue(stored);
    expect(await service.setComment(stored.id, "Mine")).toEqual(stored);
    expect(set).toHaveBeenCalledWith(stored.id, "Mine");

    set.mockRejectedValue("gone");
    expect(await service.setComment(stored.id, "x")).toBeNull();
    expect(service.notice()?.error).toBe(true);
  });

  it("removes a highlight and offers Undo, which adds it again", async () => {
    const service = new HighlightsService();
    const remove = vi.spyOn(backend, "removeHighlight").mockResolvedValue(undefined);
    const back = { ...stored, id: "20261202T101600Z-0a1b2d" };
    const add = vi.spyOn(backend, "addHighlight").mockResolvedValue(back);
    const restored = vi.fn();

    expect(await service.remove(stored, restored)).toBe(true);
    expect(remove).toHaveBeenCalledWith(stored.id);
    const notice = service.notice()!;
    expect(notice.text).toBe("Highlight removed");
    expect(notice.error).toBe(false);

    notice.undo!();
    await vi.waitFor(() => expect(restored).toHaveBeenCalledWith(back));
    expect(add).toHaveBeenCalledWith(toNewHighlight(stored));
  });

  it("keeps a highlight whose file cannot be removed", async () => {
    const service = new HighlightsService();
    vi.spyOn(backend, "removeHighlight").mockRejectedValue("locked");
    expect(await service.remove(stored, vi.fn())).toBe(false);
    expect(service.notice()).toEqual({ text: "Highlight not removed: locked", error: true });
  });

  it("asks for a comment and gives the answer, or null for Cancel", async () => {
    const service = new HighlightsService();
    const answer = service.askComment("Edit highlight comment", "old");
    expect(service.commentRequest()).toMatchObject({
      header: "Edit highlight comment",
      comment: "old",
    });
    service.commentRequest()!.resolve("new");
    expect(await answer).toBe("new");
    expect(service.commentRequest()).toBeNull();

    const first = service.askComment("A");
    const second = service.askComment("B");
    // A second request cancels the first.
    expect(await first).toBeNull();
    expect(service.commentRequest()?.header).toBe("B");
    service.commentRequest()!.resolve(null);
    expect(await second).toBeNull();
  });

  it("shows why a command did nothing", () => {
    const service = new HighlightsService();
    service.inform("Select a passage of the book first");
    expect(service.notice()).toEqual({ text: "Select a passage of the book first", error: false });
  });
});
