import { describe, expect, it } from "vitest";

import type { SwitcherEntry } from "./fuzzy";
import { bestMatch, fileLabel, highlightParts, rank, withoutChance } from "./fuzzy";

const entry = (path: string, aliases: string[] = []): SwitcherEntry => ({
  path,
  title: fileLabel(path),
  aliases,
});
const paths = (query: string, entries: SwitcherEntry[], recent: string[] = []) =>
  rank(entries, query, recent).map((m) => m.entry.path);

describe("rank", () => {
  const all = [
    entry("a/Meeting Notes.md"),
    entry("Notes.md"),
    entry("Note to self.md"),
    entry("Other.md"),
  ];

  it("drops notes that do not match", () => {
    expect(paths("note", all)).not.toContain("Other.md");
  });

  it("ranks the exact name first", () => {
    expect(paths("notes", all)[0]).toBe("Notes.md");
  });

  it("matches word initials", () => {
    expect(paths("mn", all)[0]).toBe("a/Meeting Notes.md");
  });

  it("matches aliases and reports which one", () => {
    const list = [entry("Home.md", ["Start page"]), entry("Other.md")];
    const [match] = rank(list, "start", []);
    expect(match?.entry.path).toBe("Home.md");
    expect(match?.isAlias).toBe(true);
    expect(match?.label).toBe("Start page");
  });

  it("prefers the file name when it matches better than the alias", () => {
    const [match] = rank([entry("Plan.md", ["Roadmap"])], "plan", []);
    expect(match?.isAlias).toBe(false);
  });

  it("puts recently opened notes first on equal scores", () => {
    const list = [entry("a/Todo.md"), entry("b/Todo.md"), entry("c/Todo.md")];
    expect(paths("todo", list, ["c/Todo.md", "b/Todo.md"])).toEqual([
      "c/Todo.md",
      "b/Todo.md",
      "a/Todo.md",
    ]);
  });

  it("does not let recency beat a better match", () => {
    const list = [entry("Notebook.md"), entry("Notes.md")];
    expect(paths("notes", list, ["Notebook.md"])[0]).toBe("Notes.md");
  });

  it("lists recent notes first, then the rest alphabetically, without a query", () => {
    const list = [entry("b.md"), entry("a.md"), entry("c.md")];
    expect(paths("", list, ["c.md"])).toEqual(["c.md", "a.md", "b.md"]);
    expect(paths("  ", list)).toEqual(["a.md", "b.md", "c.md"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(rank(all, "zzz", [])).toEqual([]);
  });
});

describe("rank with the matching of Helix", () => {
  it("orders word starts by file name and alias, whatever the case", () => {
    const list = [entry("Snmp.md"), entry("Home.md", ["Meeting Notes"]), entry("My Name.md")];
    expect(paths("MN", list)).toEqual(["My Name.md", "Home.md"]);
  });

  it("lists a scattered match only when nothing matches better", () => {
    expect(paths("tsb", [entry("Toggle sidebar.md")])).toEqual(["Toggle sidebar.md"]);
    expect(paths("tsb", [entry("Toggle sidebar.md"), entry("Tsb.md")])).toEqual(["Tsb.md"]);
  });

  it("finds words in any order", () => {
    expect(paths("notes meeting", [entry("Meeting notes.md")])).toEqual(["Meeting notes.md"]);
  });

  it("carries the ranges of the best label", () => {
    const [match] = rank([entry("Home.md", ["Start page"])], "sp", []);
    expect(match?.isAlias).toBe(true);
    expect(match?.ranges).toEqual([
      { start: 0, end: 1 },
      { start: 6, end: 7 },
    ]);
  });
});

describe("bestMatch and withoutChance", () => {
  it("takes the better of the texts and null without a match", () => {
    expect(bestMatch("abc", ["xyz", "abc"])?.index).toBe(1);
    expect(bestMatch("abc", ["xyz"])).toBeNull();
    expect(bestMatch("abc", [])).toBeNull();
  });

  it("drops the chance matches only when there is another one", () => {
    const scattered = (n: number) => n < 0;
    expect(withoutChance([-1, 2], scattered)).toEqual([2]);
    expect(withoutChance([-1, -2], scattered)).toEqual([-1, -2]);
    expect(withoutChance([], scattered)).toEqual([]);
  });
});

describe("highlightParts", () => {
  it("splits a label into matched and unmatched runs", () => {
    const ranges = [
      { start: 0, end: 2 },
      { start: 4, end: 5 },
    ];
    expect(highlightParts("Meeting", ranges)).toEqual([
      { text: "Me", matched: true },
      { text: "et", matched: false },
      { text: "i", matched: true },
      { text: "ng", matched: false },
    ]);
  });

  it("returns one unmatched run without ranges", () => {
    expect(highlightParts("abc", [])).toEqual([{ text: "abc", matched: false }]);
  });
});
