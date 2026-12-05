import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import {
  conditionExpression,
  fieldExpression,
  filtersText,
  filtersValue,
  numberLiteral,
  parseCondition,
  propertyField,
  readFilters,
  stringLiteral,
  validValue,
} from "./base-filter";
import type { FilterCondition, FilterValue, PropertyOperator } from "./base-filter";

const folder = (value: string, negated = false): FilterCondition => ({
  kind: "folder",
  negated,
  value,
});
const tag = (value: string, negated = false): FilterCondition => ({ kind: "tag", negated, value });
const prop = (
  field: string,
  operator: PropertyOperator,
  value: FilterValue | null = null,
): FilterCondition => ({ kind: "property", field, operator, value });
const text = (t: string): FilterValue => ({ type: "text", text: t });
const num = (t: string): FilterValue => ({ type: "number", text: t });
const day = (t: string): FilterValue => ({ type: "date", text: t });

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
    ["a comparison with a function", 'status.lower() == "done"'],
    ["a comparison of two properties in an and", { and: ['file.hasTag("a")', "rating > other"] }],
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

  describe("property conditions (#1030)", () => {
    it.each<[FilterCondition, string]>([
      [prop("status", "is", text("reading")), 'status == "reading"'],
      [prop("status", "isNot", text("done")), 'status != "done"'],
      [prop("status", "contains", text("read")), 'status.contains("read")'],
      [prop("tags", "contains", text("book")), 'tags.contains("book")'],
      [prop("author", "isEmpty"), "author.isEmpty()"],
      [prop("author", "isNotEmpty"), "!author.isEmpty()"],
      [prop("rating", "is", num("4")), "rating == 4"],
      [prop("rating", "lt", num("4")), "rating < 4"],
      [prop("rating", "le", num("-1.5")), "rating <= -1.5"],
      [prop("rating", "gt", num("0")), "rating > 0"],
      [prop("rating", "ge", num("4")), "rating >= 4"],
      [prop("due", "lt", day("2026-06-10")), 'due < date("2026-06-10")'],
      [prop("due", "is", day("2026-06-10")), 'due == date("2026-06-10")'],
      [prop("done", "isChecked"), "done == true"],
      [prop("done", "isNotChecked"), "done != true"],
      [prop("file.size", "gt", num("1000")), "file.size > 1000"],
      [prop("file.mtime", "ge", day("2026-01-01")), 'file.mtime >= date("2026-01-01")'],
      [prop("file.tags", "contains", text("book")), 'file.tags.contains("book")'],
      [prop("file.ext", "is", text("md")), 'file.ext == "md"'],
      [prop("my status", "is", text("a")), 'note["my status"] == "a"'],
      [prop("note.file.size", "isEmpty"), 'note["file.size"].isEmpty()'],
      [prop("this", "is", text("x")), 'note["this"] == "x"'],
      [prop("größe", "gt", num("2")), "größe > 2"],
      [prop("status", "is", text('say "hi" \\ \n')), 'status == "say \\"hi\\" \\\\ \\n"'],
      [prop("status", "is", text("")), 'status == ""'],
    ])("writes %j as %s and reads it back to the same row", (condition, expression) => {
      expect(conditionExpression(condition)).toBe(expression);
      expect(parseCondition(expression)).toEqual(condition);
      expect(readFilters(filtersValue([folder("Books"), condition]))).toEqual([
        folder("Books"),
        condition,
      ]);
    });

    it("reads the other ways a property and a literal are written", () => {
      expect(parseCondition("note.status=='a'")).toEqual(prop("status", "is", text("a")));
      expect(parseCondition('note["status"] != "a"')).toEqual(prop("status", "isNot", text("a")));
      expect(parseCondition(" ! author . isEmpty ( ) ")).toEqual(prop("author", "isNotEmpty"));
      expect(parseCondition('due > date( "2026-06-10" )')).toEqual(
        prop("due", "gt", day("2026-06-10")),
      );
      expect(parseCondition('due > "2026-06-10"')).toEqual(prop("due", "gt", text("2026-06-10")));
      expect(parseCondition("rating >= 04.50")).toEqual(prop("rating", "ge", num("04.50")));
      expect(conditionExpression(prop("rating", "ge", num("04.50")))).toBe("rating >= 04.50");
    });

    it.each([
      'status.lower() == "done"',
      'status == "a" && b == "c"',
      'status == "a" == "b"',
      "rating >= 4 || archived",
      "rating > other",
      "rating > 4.",
      "rating > - 4",
      "rating > 1e3",
      "done == false",
      "done < true",
      "!done",
      "done",
      '!status == "a"',
      "!!author.isEmpty()",
      "author.isEmpty(1)",
      "tags.contains(4)",
      'tags.contains("a", "b")',
      'tags.containsAny("a")',
      'due > date("2026-06-10 10:00")',
      "due > date(start)",
      'my-status == "a"',
      'this == "a"',
      'file == "a"',
      "note.file.size == 1",
      "file.properties.isEmpty()",
      "file.Size > 1",
      "formula.total > 1",
      'this.status == "a"',
      'status == "a',
      '"a" == status',
      "(rating > 4)",
    ])("does not read %s as a row", (expression) => {
      expect(parseCondition(expression)).toBeNull();
    });

    it("names a property as `order` does and writes it as the parser reads it", () => {
      expect(propertyField("status")).toBe("status");
      expect(propertyField("file.size")).toBe("note.file.size");
      expect(fieldExpression("note.file.size")).toBe('note["file.size"]');
      expect(fieldExpression("true")).toBe('note["true"]');
      expect(fieldExpression("file.size")).toBe("file.size");
    });

    it("writes a number without an exponent and checks a value before it is written", () => {
      expect(numberLiteral(4)).toBe("4");
      expect(numberLiteral(-1.5)).toBe("-1.5");
      expect(numberLiteral(1e21)).toBe("1000000000000000000000");
      expect(numberLiteral(1e-7)).toBe("0.0000001");
      expect(numberLiteral(Number.NaN)).toBeNull();
      expect(validValue(num("4"))).toBe(true);
      expect(validValue(num("4e3"))).toBe(false);
      expect(validValue(day("2026-06-10"))).toBe(true);
      expect(validValue(day("June 10"))).toBe(false);
      expect(validValue(text(""))).toBe(true);
    });
  });
});
