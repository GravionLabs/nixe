import { describe, expect, it } from "vitest";

import { applyLinkChanges, readLinkNote, setPinnedText } from "./link-note";

const NOTE = `---
type: link
url: https://example.com/a
title: "An article"
tags:
  - reading
status: read
archive:
  - .archive/A.html
---

## Notes
`;

describe("readLinkNote", () => {
  it("reads a link note", () => {
    expect(readLinkNote("Links/Web/A.md", NOTE, "Links")).toMatchObject({
      address: "https://example.com/a",
      link: {
        title: "An article",
        tags: ["reading"],
        status: "read",
        pinned: false,
        url: "https://example.com/a",
        collection: "Web",
        archive: [".archive/A.html"],
      },
    });
  });

  it("falls back to the file name and keeps an address that is not of the web", () => {
    const note = readLinkNote("Links/B.md", "---\ntype: link\nurl: file:///x\n---\n", "Links");
    expect(note).toMatchObject({ address: "file:///x", link: { title: "B", url: null } });
  });

  it.each(["Body\n", "---\ntype: note\n---\n", "---\ntype: [\n---\n"])("is null for %j", (text) => {
    expect(readLinkNote("A.md", text, "Links")).toBeNull();
  });
});

describe("applyLinkChanges", () => {
  it("changes only the given properties", () => {
    const text = applyLinkChanges(NOTE, { title: "New", tags: ["a", "b"], description: "About" });
    expect(text).toContain('title: "New"\n');
    expect(text).toContain("tags:\n  - a\n  - b\n");
    expect(text).toContain("description: About\n");
    expect(text).toContain("url: https://example.com/a\n");
    expect(text.endsWith("## Notes\n")).toBe(true);
  });

  it("leaves out an emptied description and keeps an empty tag list", () => {
    const described = applyLinkChanges(NOTE, { description: "About" });
    const text = applyLinkChanges(described, { description: "", tags: [] });
    expect(text).not.toContain("description");
    expect(readLinkNote("A.md", text, "Links")!.link.tags).toEqual([]);
    expect(text).toContain("tags:");
  });

  it("keeps the text without changes", () => {
    expect(applyLinkChanges(NOTE, {})).toBe(NOTE);
  });
});

describe("setPinnedText", () => {
  it("writes pinned: true and removes it again", () => {
    const pinned = setPinnedText(NOTE, true);
    expect(pinned).toContain("pinned: true\n");
    expect(readLinkNote("A.md", pinned, "Links")!.link.pinned).toBe(true);
    expect(setPinnedText(pinned, false)).toBe(NOTE);
  });
});
