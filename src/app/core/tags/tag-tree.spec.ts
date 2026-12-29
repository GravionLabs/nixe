import { describe, expect, it } from "vitest";

import type { TagTreeRow } from "../file/backend";
import {
  filterTags,
  findTag,
  sortTags,
  tagNeedle,
  tagTree,
  unfoldedAfterRename,
  visibleTags,
} from "./tag-tree";
import type { TagNode } from "./tag-tree";

const row = (tag: string, count = 1, total = count): TagTreeRow => ({ tag, count, total });

const shape = (nodes: readonly TagNode[]): unknown[] =>
  nodes.map((n) => (n.children.length ? [n.name, n.level, shape(n.children)] : [n.name, n.level]));

describe("tagTree", () => {
  it("nests tags below their parent, also when a sibling sorts in between", () => {
    const tree = tagTree([
      row("Work", 0, 2),
      row("work-old"),
      row("work/next"),
      row("work/next/a"),
    ]);
    expect(shape(tree)).toEqual([
      ["Work", 1, [["next", 2, [["a", 3]]]]],
      ["work-old", 1],
    ]);
    expect(tree[0]).toMatchObject({ key: "work", tag: "Work", count: 0, total: 2 });
    expect(tree[0]!.children[0]).toMatchObject({ tag: "work/next", parent: "work" });
  });

  it("is empty without rows", () => {
    expect(tagTree([])).toEqual([]);
  });

  it("passes over the empty levels of a frontmatter tag", () => {
    const tree = tagTree([row("/a"), row("a"), row("a//b"), row("c/")]);
    expect(shape(tree)).toEqual([
      ["/a".slice(1), 1],
      ["a", 1, [["b", 2]]],
      ["c/", 1],
    ]);
  });
});

describe("visibleTags", () => {
  const tree = tagTree([row("a"), row("a/b"), row("a/b/c"), row("d")]);
  const tags = (unfolded: string[]) => visibleTags(tree, new Set(unfolded)).map((n) => n.tag);

  it("lists the children of unfolded tags only", () => {
    expect(tags([])).toEqual(["a", "d"]);
    expect(tags(["a"])).toEqual(["a", "a/b", "d"]);
    expect(tags(["a", "a/b"])).toEqual(["a", "a/b", "a/b/c", "d"]);
    // Below a folded parent nothing shows, whatever is unfolded there.
    expect(tags(["a/b"])).toEqual(["a", "d"]);
  });
});

const tagNames = (nodes: readonly TagNode[]): unknown[] =>
  nodes.map((n) => (n.children.length ? [n.tag, tagNames(n.children)] : n.tag));

describe("sortTags", () => {
  it("orders every level by name, without case and with numbers by value", () => {
    const tree = tagTree([row("v10"), row("b"), row("V2"), row("b/z"), row("b/A"), row("äpfel")]);
    expect(tagNames(sortTags(tree, "name", "de"))).toEqual([
      "äpfel",
      ["b", ["b/A", "b/z"]],
      "V2",
      "v10",
    ]);
  });

  it("follows the language of the app", () => {
    const tree = tagTree([row("z"), row("ö")]);
    expect(tagNames(sortTags(tree, "name", "de"))).toEqual(["ö", "z"]);
    expect(tagNames(sortTags(tree, "name", "sv"))).toEqual(["z", "ö"]);
  });

  it("puts the most notes first on every level, equal counts by name", () => {
    const tree = tagTree([row("c", 1), row("a", 1), row("b", 0, 5), row("b/y", 2), row("b/x", 3)]);
    expect(tagNames(sortTags(tree, "count", "en-US"))).toEqual([["b", ["b/x", "b/y"]], "a", "c"]);
    // The tree itself stays as it was.
    expect(tagNames(tree)).toEqual(["c", "a", ["b", ["b/y", "b/x"]]]);
  });
});

describe("filterTags", () => {
  const tree = tagTree([row("Work"), row("work/Next"), row("work/old"), row("home"), row("c#")]);
  const found = (text: string) => tagNames(filterTags(tree, text));

  it("keeps the tags whose full name contains the text, and their parents", () => {
    expect(found("NEX")).toEqual([["Work", ["work/Next"]]]);
    expect(found("k/o")).toEqual([["Work", ["work/old"]]]);
    expect(found("wor")).toEqual([["Work", ["work/Next", "work/old"]]]);
    expect(found("zzz")).toEqual([]);
  });

  it("ignores one leading # and filters nothing without a text", () => {
    expect(found("#home")).toEqual(["home"]);
    expect(found("c#")).toEqual(["c#"]);
    expect(found("##home")).toEqual([]);
    expect(found("")).toEqual(tagNames(tree));
    expect(found("#")).toEqual(tagNames(tree));
    expect(tagNeedle("#Ab")).toBe("ab");
  });
});

describe("findTag", () => {
  const tree = tagTree([row("Work"), row("work/Next"), row("home")]);

  it.each([
    ["WORK", "Work"],
    ["work/next", "work/Next"],
    ["next", undefined],
    ["", undefined],
  ])("finds %j as %j", (tag, found) => {
    expect(findTag(tree, tag)?.tag).toBe(found);
  });
});

describe("unfoldedAfterRename", () => {
  const added = (open: string[], from: string, to: string) =>
    [...unfoldedAfterRename(new Set(open), from, to)].filter((key) => !open.includes(key));

  it("unfolds the branch under its new name, not a tag that only starts alike", () => {
    expect(added(["work", "work/next", "workshop"], "Work", "Job")).toEqual(["job", "job/next"]);
  });

  it("keeps a folded branch folded and unfolds the parents of the new name", () => {
    expect(added(["home"], "work", "a/b/c")).toEqual(["a", "a/b"]);
  });

  it("keeps the old names, for an undo", () => {
    expect([...unfoldedAfterRename(new Set(["work"]), "work", "job")]).toContain("work");
  });
});
