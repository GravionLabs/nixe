import { describe, expect, it } from "vitest";

import type { SearchExpr } from "./search-query";
import { onlyExcludes, parseSearchQuery, searchTerms, tagOperator } from "./search-query";

/** The expression of a query in short: `&(a |(b c))`, `-a`, `tag=x`. */
const shape = (expr: SearchExpr): string => {
  switch (expr.kind) {
    case "all":
      return `&(${expr.parts.map(shape).join(" ")})`;
    case "any":
      return `|(${expr.parts.map(shape).join(" ")})`;
    case "not":
      return `-${shape(expr.part)}`;
    case "text":
      return expr.term.phrase ? `"${expr.term.text}"` : expr.term.text;
    default:
      return `${expr.kind}=${expr.value}`;
  }
};
const read = (input: string): string => shape(parseSearchQuery(input).expr);

describe("parseSearchQuery", () => {
  it.each([
    ["a b OR c", "&(a |(b c))"],
    ['a OR "B c" OR d', '&(|(a "b c" d))'],
    ["(a OR b) c", "&(|(a b) c)"],
    ["(a b) OR c", "&(|(&(a b) c))"],
    ["((a OR b) c) OR d", "&(|(&(|(a b) c) d))"],
    ["-(a b)", "&(-&(a b))"],
    ["-(a OR b)", "&(-|(a b))"],
    ["tag:x OR path:y OR z", "&(|(tag=x path=y z))"],
    ["(a) OR file:F", "&(|(a file=f))"],
    ["root:r root:s a", "&(|(root=r root=s) a)"],
    ["a ()", "&(a)"],
    ["a -() (( ))", "&(a)"],
    ["(a OR b", "&(|(a b))"],
    ["a (b -", "&(a b)"],
    ["f(x)", "&(f(x))"],
    ["NEAR(c d)", "&(near(c d))"],
    ['"(a b)"', '&("(a b)")'],
    ["(f(x) b)", "&(&(f(x) b))"],
    ["a)", "&(a))"],
  ])("reads %j", (input, expected) => {
    expect(read(input)).toBe(expected);
  });

  it.each([
    ["a or b", "&(a or b)"],
    ['a "OR" b', '&(a "or" b)'],
    ["OR b", "&(or b)"],
    ["a OR", "&(a or)"],
    ["(a OR) b", "&(b &(a or))"],
    ["a - OR b", "&(a or b)"],
    ["a OR -b", "&(a or -b)"],
    ["-(a) OR b", "&(or b -a)"],
    ["a OR ()", "&(a or)"],
    ["a OR -(b)", "&(a or -b)"],
  ])("keeps OR a plain word in %j", (input, expected) => {
    expect(read(input)).toBe(expected);
  });

  it("reads what a minus excludes, and the quoted operands", () => {
    expect(read('-x -"Y z" -tag:#T -path:./dir/ -file:F -root:"My Wiki" file:"a b"c - ""')).toBe(
      '&(c -x -"y z" -tag=t -path=dir/ -file=f -root=my wiki file=a b)',
    );
  });

  it("lists the tags every hit has and what closes the query", () => {
    expect(parseSearchQuery("tag:a (tag:b OR x) -tag:c").tags).toEqual(["a"]);
    expect(parseSearchQuery("(tag:a x) OR (tag:a y)").tags).toEqual(["a"]);
    expect(parseSearchQuery('-(a (b "c').closer).toBe('"))');
    expect(parseSearchQuery("f(x").closer).toBe("");
  });

  it("returns on junk and on 10,000 open parentheses", () => {
    const parts = ["a", "OR", "-", '"', "(", ")", "((", "-(", "()", "tag:", "\0", " "];
    for (const x of parts) {
      for (const y of parts) {
        for (const z of parts) {
          expect(() => parseSearchQuery(`${x}${y}${z} ${x} ${y}`)).not.toThrow();
        }
      }
    }
    expect(read(`${"(".repeat(10_000)}a`)).toBe("&(a)");
    expect(() => parseSearchQuery("-(a ".repeat(10_000))).not.toThrow();
  });

  it("tells a query that only excludes", () => {
    expect(onlyExcludes("-a -tag:b", false)).toBe(true);
    expect(onlyExcludes("root:w -a", false)).toBe(true);
    expect(onlyExcludes("root:w -a", true)).toBe(false);
    expect(onlyExcludes("-root:w", false)).toBe(true);
    for (const query of ["-(a b)", "(-a)", "a OR (-b)"]) {
      expect(onlyExcludes(query, false), query).toBe(true);
    }
    expect(onlyExcludes("a -b", false)).toBe(false);
    expect(onlyExcludes("a -(b c)", false)).toBe(false);
    expect(onlyExcludes("-", false)).toBe(false);
    expect(onlyExcludes("root:w", false)).toBe(false);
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

describe("property filters", () => {
  const property = (name: string, value: string | null = null) => ({
    kind: "property",
    name,
    value,
  });
  const parts = (query: string) => {
    const { expr } = parseSearchQuery(query);
    return expr.kind === "all" ? expr.parts : [expr];
  };

  it.each([
    ["[Status]", property("status")],
    ["[status:]", property("status")],
    ["[status:Done]", property("status", "done")],
    ["[due date: next week ]", property("due date", "next week")],
    ["[time:12:30]", property("time", "12:30")],
    ['[person:"[[Anna]]"]', property("person", "[[anna]]")],
    ['[a: "x]:y" ]', property("a", "x]:y")],
  ])("reads %s as a filter", (query, expected) => {
    expect(parts(query)).toEqual([expected]);
  });

  it("combines filters with a minus, OR and groups", () => {
    expect(parts("-[a] ([b] OR [c])")).toEqual([
      { kind: "not", part: property("a") },
      { kind: "any", parts: [property("b"), property("c")] },
    ]);
  });

  it.each([
    "[[Note]]",
    "[ ]",
    "[]",
    "[:x]",
    "[text](url)",
    "a[1]",
    "[open",
    '[a:"x]',
    '[a:"x" y]',
    "[a]b",
    "[a[b]",
    '"see [a] here"',
  ])("keeps %s as text", (query) => {
    expect(JSON.stringify(parseSearchQuery(query))).not.toContain("property");
  });
});

describe("line: and section:", () => {
  const terms = (query: string): string[] =>
    searchTerms(parseSearchQuery(query).expr).map((t) => t.text);

  it("asks for a term when a scope only excludes", () => {
    expect(onlyExcludes("line:(-a)", false)).toBe(true);
    expect(onlyExcludes("-line:(a)", false)).toBe(true);
    expect(onlyExcludes("b line:(-a)", false)).toBe(false);
  });

  it("reads operands inside as text and closes an open group", () => {
    expect(terms("section:(tag:x [a]) line:y")).toEqual(["tag:x", "[a]", "y"]);
    expect(parseSearchQuery("line:(a tag:#t").tags).toEqual([]);
    expect(parseSearchQuery('line:("a').closer).toBe('")');
  });

  it("stays a word before a blank or the end", () => {
    expect(terms("line: two section:")).toEqual(["line:", "two", "section:"]);
  });
});

describe("task:, task-todo: and task-done:", () => {
  const expr = (input: string): unknown => parseSearchQuery(input).expr;
  const task = (done: boolean | null, inner: unknown): unknown => ({
    kind: "all",
    parts: [{ kind: "task", done, inner }],
  });
  const any = { kind: "all", parts: [] };

  it("reads the state and what a task has to hold", () => {
    const call = { kind: "text", term: { text: "call", phrase: false } };
    expect(expr("task:Call")).toEqual(task(null, call));
    expect(expr("task-todo:(call)")).toEqual(task(false, call));
    expect(expr("task-done:call")).toEqual(task(true, call));
  });

  it("asks for any task with empty quotes", () => {
    expect(expr('task:""')).toEqual(task(null, any));
    expect(expr('task-done:"')).toEqual(task(true, any));
    expect(parseSearchQuery('task:"').closer).toBe('"');
  });

  it("keeps the operator before a blank as a word", () => {
    expect(searchTerms(parseSearchQuery("task: milk task-todo:").expr).map((t) => t.text)).toEqual([
      "task:",
      "milk",
      "task-todo:",
    ]);
  });

  it("asks for a term when a task operator only excludes", () => {
    expect(onlyExcludes('-task-todo:""', false)).toBe(true);
    expect(onlyExcludes("task:(-a)", false)).toBe(true);
    expect(onlyExcludes('b -task-todo:""', false)).toBe(false);
  });
});

describe("regular expressions", () => {
  const patterns = (input: string): string[] => {
    const found = (e: SearchExpr): string[] => {
      if (e.kind === "all" || e.kind === "any") return e.parts.flatMap(found);
      if (e.kind === "not") return found(e.part);
      if ("inner" in e) return found(e.inner);
      return e.kind === "regex" ? [e.pattern] : [];
    };
    return found(parseSearchQuery(input).expr);
  };

  it.each([
    [String.raw`/\d{4}/`, [String.raw`\d{4}`]],
    ['/a b "c" (d)/', ['a b "c" (d)']],
    [String.raw`/a\/b/`, [String.raw`a\/b`]],
    ["-/x/", ["x"]],
    ["line:/a/", ["a"]],
    ["(/a/) OR /OR/", ["a", "OR"]],
  ])("reads an expression in %s", (input, expected) => {
    expect(patterns(input)).toEqual(expected);
  });

  it.each(["/usr/bin/", "1/2", "and/or", "/open", '"/a/"', "path:/a/", "/a/b"])(
    "keeps %s as text",
    (input) => {
      expect(patterns(input)).toEqual([]);
    },
  );

  it("is no word the query highlights", () => {
    expect(searchTerms(parseSearchQuery("/a/").expr)).toEqual([]);
  });
});
