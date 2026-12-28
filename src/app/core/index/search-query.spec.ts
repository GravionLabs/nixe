import { describe, expect, it } from "vitest";

import { onlyExcludes, parseSearchQuery, tagOperator } from "./search-query";

const words = (input: string): string[][] =>
  parseSearchQuery(input).groups.map((group) => group.map((term) => term.text));

describe("parseSearchQuery", () => {
  it("joins the two terms next to an upper-case OR", () => {
    expect(words("a b OR c")).toEqual([["a"], ["b", "c"]]);
    expect(words('a OR "B c" OR d')).toEqual([["a", "b c", "d"]]);
  });

  it("keeps OR a plain word elsewhere", () => {
    expect(words("a or b")).toEqual([["a"], ["or"], ["b"]]);
    expect(words('"a OR b"')).toEqual([["a or b"]]);
    expect(words('a "OR" b')).toEqual([["a"], ["or"], ["b"]]);
    for (const operand of ["tag:x", "path:x", "root:x", "file:x"]) {
      expect(words(`a OR ${operand}`), operand).toEqual([["a"], ["or"]]);
      expect(words(`${operand} OR b`), operand).toEqual([["or"], ["b"]]);
    }
    expect(words("a - OR b")).toEqual([["a"], ["or"], ["b"]]);
    expect(words("a OR -b")).toEqual([["a"], ["or"]]);
  });

  it("reads what a minus excludes, and the quoted operands", () => {
    const query = parseSearchQuery(
      '-x -"Y z" -tag:#T -path:./dir/ -file:F -root:"My Wiki" file:"a b"c - ""',
    );
    expect(query.not).toEqual({
      terms: [
        { text: "x", phrase: false },
        { text: "y z", phrase: true },
      ],
      tags: ["t"],
      paths: ["dir/"],
      files: ["f"],
      roots: ["my wiki"],
    });
    expect(query.files).toEqual(["a b"]);
    expect(words('file:"a b"c - ""')).toEqual([["c"]]);
  });

  it("tells a query that only excludes", () => {
    expect(onlyExcludes("-a -tag:b", false)).toBe(true);
    expect(onlyExcludes("root:w -a", false)).toBe(true);
    expect(onlyExcludes("root:w -a", true)).toBe(false);
    expect(onlyExcludes("a -b", false)).toBe(false);
    expect(onlyExcludes("-", false)).toBe(false);
    expect(onlyExcludes("", false)).toBe(false);
  });
});

describe("tagOperator", () => {
  it("writes the operator that finds the tag, quoted when it has a blank", () => {
    expect(tagOperator("work/next")).toBe("tag:#work/next");
    expect(tagOperator("two words")).toBe('tag:"two words"');
    expect(parseSearchQuery(tagOperator("Two Words")).tags).toEqual(["two words"]);
  });
});
