import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { searchNotes } from "./search";

const notes = [
  { path: "Apple.md", title: "Apple", text: "---\ntags: [fruit/sweet]\n---\napple pie" },
  { path: "Banana.md", title: "Banana", text: "banana bread #fruit" },
  { path: "dir/Cherry.md", title: "Cherry", text: "cherry pie with apple juice" },
  { path: "apple-dir/Date.md", title: "Date", text: "a date, or two Öfen" },
];

const paths = (query: string, root: string | null = null): string[] =>
  searchNotes(notes, query, root).map((hit) => hit.path);

describe("the search of the demo backend", () => {
  it("matches word prefixes, phrases and either side of an OR", () => {
    expect(paths("ban")).toEqual(["Banana.md"]);
    expect(paths("anana")).toEqual([]);
    expect(paths('"apple juice"')).toEqual(["dir/Cherry.md"]);
    expect(paths('"apple jui"')).toEqual([]);
    expect(paths("banana OR date")).toEqual(["Banana.md", "apple-dir/Date.md"]);
    expect(paths("ofen")).toEqual(["apple-dir/Date.md"]);
  });

  it("applies the operands and the minus", () => {
    expect(paths("tag:#fruit")).toEqual(["Apple.md", "Banana.md"]);
    expect(paths("tag:fruit -tag:fruit/sweet")).toEqual(["Banana.md"]);
    expect(paths("pie -cherry")).toEqual(["Apple.md"]);
    expect(paths("pie -path:dir/")).toEqual(["Apple.md"]);
    expect(paths("file:APPLE")).toEqual(["Apple.md"]);
    expect(paths("pie -file:apple")).toEqual(["dir/Cherry.md"]);
    expect(paths("-apple")).toEqual([]);
    expect(paths("root:Notes")).toEqual([]);
    expect(paths("apple root:other", "Notes")).toEqual([]);
    expect(paths("apple -root:notes", "Notes")).toEqual([]);
    expect(paths("apple root:notes", "Notes")).toHaveLength(2);
  });

  it("marks the terms looked for and no excluded one", () => {
    const [hit] = searchNotes(notes, "pie -cherry", null);
    expect(hit!.snippets).toEqual([{ line: 4, text: "apple \u0001pie\u0002" }]);
  });
});

describe("line: and section: in the demo backend", () => {
  const note = {
    path: "n.md",
    title: "n",
    text: "dog alone\n# Pets\nthe dog\nand the cat\n```\n# no\n```\n## Other\ndog cat",
  };
  const lines = (query: string): number[] =>
    searchNotes([note], query, null).flatMap((hit) => hit.snippets.map((s) => s.line));

  it("marks the lines that satisfy them", () => {
    expect(lines("line:(dog cat)")).toEqual([9]);
    expect(lines("section:(the cat)")).toEqual([3, 4]);
    expect(lines("line:(dog cat) alone")).toEqual([1, 9]);
    expect(lines("alone -line:(dog fish)")).toEqual([1]);
  });
});

describe("task: in the demo backend", () => {
  const note = {
    path: "n.md",
    title: "n",
    text: [
      "---",
      "a: - [ ] call",
      "---",
      "call",
      "- [ ] call the bank",
      "  * [X] call Ann x",
      "~~~",
      "- [ ] call fenced",
      "~~~",
      "`%%` - [ ] no task",
      "%% open",
      "- [ ] call hidden",
      "%%",
      "- [ ]",
    ].join("\n"),
  };
  const found = (query: string): { line: number; text: string }[] =>
    searchNotes([note], query, null).flatMap((hit) => hit.snippets);

  it("lists the matching tasks and marks them behind the checkbox", () => {
    expect(found("task-done:x")).toEqual([{ line: 6, text: "  * [X] call Ann \u0001x\u0002" }]);
    expect(found('task:""').map((s) => s.line)).toEqual([5, 6, 14]);
    expect(found("task-todo:call")).toEqual([{ line: 5, text: "- [ ] \u0001call\u0002 the bank" }]);
  });
});

interface Fixture {
  notes: { path: string; text: string }[];
  cases: { query: string; paths: string[] }[];
}

// The core runs the same cases (src-tauri/src/index/syntax_tests.rs), so both parsers agree.
const shared = JSON.parse(readFileSync("fixtures/search-syntax.json", "utf8")) as Fixture;

describe("the shared cases of the search syntax", () => {
  const all = shared.notes.map((note) => ({
    ...note,
    title: note.path.slice(note.path.lastIndexOf("/") + 1, -3),
  }));

  it.each(shared.cases)("finds the notes of $query", ({ query, paths: expected }) => {
    const found = searchNotes(all, query, null).map((hit) => hit.path);
    expect(found.sort()).toEqual([...expected].sort());
  });
});

describe("regular expressions in the demo backend", () => {
  const note = { path: "n.md", title: "Title", text: "ab ab\nstart\nend\n- [ ] ab task" };
  const marked = (query: string): [number, string][] =>
    searchNotes([note], query, null).flatMap((hit) =>
      hit.snippets.map((s): [number, string] => [
        s.line,
        s.text.replaceAll("\u0001", "<").replaceAll("\u0002", ">"),
      ]),
    );

  it("marks where the matches start, up to the end of the line", () => {
    expect(marked("/ab/")).toEqual([
      [1, "<ab> <ab>"],
      [4, "- [ ] <ab> task"],
    ]);
    expect(marked("/art\\s+end/")).toEqual([[2, "st<art>"]]);
    expect(marked("line:/^sta/")).toEqual([[2, "<sta>rt"]]);
    expect(marked("task:/^ab/")).toEqual([[4, "- [ ] <ab> task"]]);
  });

  it("finds a note by an empty match without a mark, and nothing by the title", () => {
    expect(searchNotes([note], "/x*/", null)).toHaveLength(1);
    expect(marked("/x*/")).toEqual([]);
    expect(searchNotes([note], "/title/", null)).toEqual([]);
  });

  it("finds nothing with an invalid expression", () => {
    expect(searchNotes([note], "ab OR /a(/", null)).toEqual([]);
    expect(searchNotes([note], "ab -/a(/", null)).toEqual([]);
  });
});
