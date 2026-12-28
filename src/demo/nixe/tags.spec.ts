import { describe, expect, it } from "vitest";

import { tagAnswers } from "./tags";
import { DemoVault } from "./vault";

const vault = (notes: Record<string, string>) => new DemoVault("/vault", notes, 0);

describe("the tags of the demo backend", () => {
  it("counts the tags once per note, most used first", () => {
    const v = vault({ "a.md": "#one #two #two", "b.md": "#two", ".agents/c.md": "#one" });
    expect(tagAnswers(v).tags()).toEqual([
      { tag: "two", count: 2 },
      { tag: "one", count: 1 },
    ]);
  });

  it("brings the parents and counts a note once per branch", () => {
    const v = vault({
      "a.md": "#work #work/next #work/later/",
      "b.md": "---\ntags: [area/home/garden, '#workshop']\n---\n",
      ".nixe/highlights/c.md": "#work",
    });
    expect(tagAnswers(v).tag_tree()).toEqual([
      { tag: "area", count: 0, total: 1 },
      { tag: "area/home", count: 0, total: 1 },
      { tag: "area/home/garden", count: 1, total: 1 },
      { tag: "work", count: 1, total: 1 },
      { tag: "work/later", count: 1, total: 1 },
      { tag: "work/next", count: 1, total: 1 },
      { tag: "workshop", count: 1, total: 1 },
    ]);
  });

  it("makes one row of tags that differ in case, spelled like the first in byte order", () => {
    const v = vault({ "a.md": "#work/a #zoo #Zoo/q", "b.md": "#Work/b", "c.md": "#zOO" });
    expect(tagAnswers(v).tag_tree()).toEqual([
      { tag: "Work", count: 0, total: 2 },
      { tag: "work/a", count: 1, total: 1 },
      { tag: "Work/b", count: 1, total: 1 },
      { tag: "zOO", count: 2, total: 2 },
      { tag: "Zoo/q", count: 1, total: 1 },
    ]);
  });

  it("reads a frontmatter text with several tags", () => {
    const v = vault({ "a.md": "---\nTag: '#one, two'\n---\n" });
    expect(tagAnswers(v).tag_tree()).toEqual([
      { tag: "one", count: 1, total: 1 },
      { tag: "two", count: 1, total: 1 },
    ]);
  });

  it("answers an empty list for a vault without tags", () => {
    expect(tagAnswers(vault({ "a.md": "no tag" })).tag_tree()).toEqual([]);
  });
});
