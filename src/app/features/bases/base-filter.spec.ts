import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import {
  conditionExpression,
  filtersText,
  filtersValue,
  parseCondition,
  readFilters,
  stringLiteral,
} from "./base-filter";
import type { FilterCondition } from "./base-filter";

const folder = (value: string, negated = false): FilterCondition => ({
  kind: "folder",
  negated,
  value,
});
const tag = (value: string, negated = false): FilterCondition => ({ kind: "tag", negated, value });

describe("base-filter", () => {
  it("writes the expression of each condition", () => {
    expect(conditionExpression(folder("Books"))).toBe('file.inFolder("Books")');
    expect(conditionExpression(folder("Books", true))).toBe('!file.inFolder("Books")');
    expect(conditionExpression(tag("book"))).toBe('file.hasTag("book")');
    expect(conditionExpression(tag("done", true))).toBe('!file.hasTag("done")');
  });

  it("escapes a quote, a backslash, a line break and a tab", () => {
    expect(stringLiteral('a "b" \\ c')).toBe('"a \\"b\\" \\\\ c"');
    expect(stringLiteral("a\nb\tc")).toBe('"a\\nb\\tc"');
  });

  it.each([
    folder("Books"),
    folder("Reading/Sci-fi", true),
    folder('It\'s "quoted" \\ here'),
    folder("line\nbreak\ttab"),
    tag("project/active"),
    tag("#odd", true),
    folder(""),
  ])("reads back the condition it wrote: %j", (condition) => {
    expect(parseCondition(conditionExpression(condition))).toEqual(condition);
  });

  it("reads single quotes and spaces as the expression parser does", () => {
    expect(parseCondition("  ! file.inFolder( 'Books' ) ")).toEqual(folder("Books", true));
    expect(parseCondition("file.hasTag('it\\'s')")).toEqual(tag("it's"));
  });

  it.each([
    'file.hasTag("a", "b")',
    "file.inFolder(folder)",
    'file.inFolder("a") && file.hasTag("b")',
    '!!file.inFolder("a")',
    'file.inFolder("a',
    'file.hasLink("a")',
    'status == "done"',
    '(file.inFolder("a"))',
  ])("does not read %s as a condition", (expression) => {
    expect(parseCondition(expression)).toBeNull();
  });

  it("writes none, one expression or an and of them", () => {
    expect(filtersValue([])).toBeUndefined();
    expect(filtersValue([folder("Books")])).toBe('file.inFolder("Books")');
    expect(filtersValue([folder("Books"), tag("done", true)])).toEqual({
      and: ['file.inFolder("Books")', '!file.hasTag("done")'],
    });
  });

  it("reads back every filters value it writes", () => {
    for (const conditions of [[], [tag("a")], [folder("x", true), tag('q"\\'), folder("y")]]) {
      expect(readFilters(filtersValue(conditions))).toEqual(conditions);
    }
  });

  it("reads no key, an expression and an and of conditions", () => {
    expect(readFilters(undefined)).toEqual([]);
    expect(readFilters(null)).toEqual([]);
    expect(readFilters({ and: [] })).toEqual([]);
    expect(readFilters(parse('and:\n  - file.hasTag("a")\n  - \'!file.inFolder("b")\'\n'))).toEqual(
      [tag("a"), folder("b", true)],
    );
  });

  it.each([
    ["an or", { or: ['file.hasTag("a")'] }],
    ["a not", { not: ['file.hasTag("a")'] }],
    ["a group in a group", { and: [{ and: ['file.hasTag("a")'] }] }],
    ["and with another key", { and: ['file.hasTag("a")'], or: [] }],
    ["a comparison", 'status == "done"'],
    ["a comparison in an and", { and: ['file.hasTag("a")', "rating > 3"] }],
    ["a list", ['file.hasTag("a")']],
    ["a number", 3],
    ["an and that is no list", { and: 'file.hasTag("a")' }],
  ])("does not read %s", (_, value) => {
    expect(readFilters(value)).toBeNull();
  });

  it("shows an expression as it is and a group as its YAML", () => {
    expect(filtersText("rating > 3")).toBe("rating > 3");
    expect(filtersText({ or: ['file.hasTag("a")', "b"] })).toBe('or:\n  - file.hasTag("a")\n  - b');
  });
});
