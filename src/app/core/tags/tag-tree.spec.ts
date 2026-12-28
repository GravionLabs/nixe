import { describe, expect, it } from "vitest";

import type { TagTreeRow } from "../file/backend";
import { tagTree, visibleTags } from "./tag-tree";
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
