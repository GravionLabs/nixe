import { describe, expect, it } from "vitest";

import {
  activeFormats,
  applyFormat,
  applyFormats,
  belowFrontmatter,
  type FormatAction,
} from "./format-core";

/** `«…»` marks the selection, `¦` the cursor. */
function parse(marked: string): { text: string; from: number; to: number } {
  const open = marked.indexOf("«");
  if (open >= 0) {
    const text = marked.replace("«", "").replace("»", "");
    return { text, from: open, to: marked.indexOf("»") - 1 };
  }
  const at = marked.indexOf("¦");
  return { text: marked.replace("¦", ""), from: at, to: at };
}

/** The text after the command, with the selection marked the same way. */
function run(marked: string, action: FormatAction): string {
  const { text, from, to } = parse(marked);
  const { changes, selection } = applyFormat(text, from, to, action);
  let next = text;
  for (const c of [...changes].reverse()) {
    next = next.slice(0, c.from) + c.insert + next.slice(c.to);
  }
  const { from: a, to: b } = selection;
  return a === b
    ? `${next.slice(0, a)}¦${next.slice(a)}`
    : `${next.slice(0, a)}«${next.slice(a, b)}»${next.slice(b)}`;
}

const active = (marked: string) => {
  const { text, from, to } = parse(marked);
  return [...activeFormats(text, [{ from, to }])].sort();
};

describe("bold and italic", () => {
  it.each<[string, FormatAction, string]>([
    ["a «word» b", "bold", "a **«word»** b"],
    ["a **«word»** b", "bold", "a «word» b"],
    ["a «**word**» b", "bold", "a «word» b"],
    ["a «word » b", "italic", "a *«word* » b"],
    ["a wo¦rd b", "bold", "a **wo¦rd** b"],
    ["a **wo¦rd** b", "bold", "a wo¦rd b"],
    ["a word¦ b", "italic", "a *word¦* b"],
    ["a ¦ b", "bold", "a **¦** b"],
    ["a **¦** b", "bold", "a ¦ b"],
    ["a *¦* b", "italic", "a ¦ b"],
    ["a **¦** b", "italic", "a ***¦*** b"],
    ["**«text»**", "italic", "***«text»***"],
    ["***«text»***", "italic", "**«text»**"],
    ["***«text»***", "bold", "*«text»*"],
    ["*«text»*", "bold", "***«text»***"],
    ["_«text»_", "italic", "«text»"],
    ["__«text»__", "bold", "«text»"],
    ["**_«text»_**", "italic", "**«text»**"],
    ["**two wo¦rds**", "bold", "two wo¦rds"],
    ["«**a** and **b**»", "bold", "**«a and b»**"],
    ["«a **bo»ld** x", "bold", "**«a bo»ld** x"],
    ["**bo«ld»**", "italic", "**bo*«ld»***"],
    ["- ¦", "bold", "- **¦**"],
    ["¦- item", "bold", "¦- **item**"],
    ["¦- **item**", "bold", "¦- item"],
    ["-¦ **item**", "bold", "-¦ item"],
    ["¦- ", "bold", "- **¦**"],
    ["¦- (a)", "bold", "- **¦**(a)"],
    ["- **¦**(a)", "bold", "- ¦(a)"],
    ["¦**bold**", "bold", "¦bold"],
    ["**bold**¦", "bold", "bold¦"],
    ["**foo*¦*", "italic", "***foo**¦*"],
    ["snake_ca¦se", "italic", "*snake_ca¦se*"],
    ["`a*b` «c*»", "italic", "`a*b` *«c*»*"],
  ])("%s with %s", (input, action, expected) => {
    expect(run(input, action)).toBe(expected);
  });

  it.each<[string, FormatAction, string]>([
    ["**«5*3»**", "bold", "«5*3»"],
    ["**«count(*)»**", "bold", "«count(*)»"],
    ["**two wo¦rds 5*3**", "bold", "two wo¦rds 5*3"],
    ["(**«5*3»**)", "bold", "(«5*3»)"],
    ["«**two\nwords**»", "bold", "«two\nwords»"],
    ["**two\nwo¦rds**", "bold", "two\nwo¦rds"],
    ["**tw¦o\nwords**", "bold", "tw¦o\nwords"],
    ["*two\nwo¦rds*", "italic", "two\nwo¦rds"],
    ["> **two\n> wo¦rds**", "bold", "> two\n> wo¦rds"],
    ["- **two\n  wo¦rds**", "bold", "- two\n  wo¦rds"],
    ["**two\n«words**»", "bold", "two\n«words»"],
    ["«**two\nwords**»", "italic", "«***two*\n*words***»"],
    ["«***two*\n*words***»", "italic", "«**two\nwords**»"],
    ["«a **two\nwords** b»", "bold", "**«a two\nwords b»**"],
    ["x «y **two\nwor»ds**", "italic", "x *«y **two\nwor»ds***"],
    ["**two\n\nwo¦rds**", "bold", "**two\n\n**wo¦rds****"],
    ["- **two\n- wo¦rds**", "bold", "- **two\n- **wo¦rds****"],
    ["```\n**a\n```\nwo¦rd**", "bold", "```\n**a\n```\n**wo¦rd****"],
    ["```\n```js\n**a\nwo¦rd**", "bold", "```\n```js\n**a\nwo¦rd**"],
  ])("emphasis within its paragraph: %j with %s", (input, action, expected) => {
    expect(run(input, action)).toBe(expected);
  });

  it.each<[string, FormatAction, string]>([
    ["**«read (*Dune*) now»**", "bold", "«read (*Dune*) now»"],
    ['**«read "*Dune*" now»**', "bold", '«read "*Dune*" now»'],
    ["*re¦ad (**Dune**) now*", "italic", "re¦ad (**Dune**) now"],
    ['*re¦ad "**Dune**" now*', "italic", 're¦ad "**Dune**" now'],
    ["**re¦ad (*Dune*) now**", "bold", "re¦ad (*Dune*) now"],
    ["__«read (_Dune_) now»__", "bold", "«read (_Dune_) now»"],
    ["read (*Du¦ne*) now", "italic", "read (Du¦ne) now"],
  ])(
    "reads marks next to punctuation as CommonMark does: %s with %s",
    (input, action, expected) => {
      expect(run(input, action)).toBe(expected);
    },
  );

  it.each<[string, FormatAction]>([
    ["read (*Dune*) now", "bold"],
    ["read (**Dune**) now", "italic"],
    ["a«(b)»", "bold"],
    ["«(b)»c", "italic"],
    ["x **y** a«(b)» z", "bold"],
    ["**a «(b)»c**", "italic"],
    ["«read (»*Dune*) now", "bold"],
  ])("takes its own marks back next to punctuation: %s with %s", (input, action) => {
    const marked = input.includes("«") ? input : `«${input}»`;
    const once = run(marked, action);
    expect(once).not.toBe(marked);
    expect(run(once, action)).toBe(marked);
  });

  it.each<[string, FormatAction, string, string]>([
    ["**foo**ba¦r", "bold", "**fooba¦r**", "fooba¦r"],
    ["**foo**«bar»", "bold", "**foo«bar»**", "foo«bar»"],
    ["«foo»**bar**", "bold", "**«foo»bar**", "«foo»bar"],
    ["fo¦o**bar**", "bold", "**fo¦obar**", "fo¦obar"],
    ["*foo*«bar»", "italic", "*foo«bar»*", "foo«bar»"],
    ["«foo»*bar*", "italic", "*«foo»bar*", "«foo»bar"],
    ["**a**«b»**c**", "bold", "**a«b»c**", "a«b»c"],
    ["***foo***«bar»", "bold", "***foo*«bar»**", "*foo*«bar»"],
    ["***foo***«bar»", "italic", "***foo**«bar»*", "**foo**«bar»"],
    ["«bar»***foo***", "bold", "**«bar»*foo***", "«bar»*foo*"],
    ["*foo***«bar» baz**", "italic", "*foo**«bar» baz***", "foo**«bar» baz**"],
    ["*foo*«bar»", "bold", "*foo***«bar»**", "*foo*«bar»"],
    ["**foo**«bar»", "italic", "**foo***«bar»*", "**foo**«bar»"],
  ])("joins a touching span of the same kind: %s with %s", (input, action, once, twice) => {
    expect(run(input, action)).toBe(once);
    expect(run(once, action)).toBe(twice);
  });

  it.each<[string, string, string]>([
    ["«a\n```js\nx\n```\nb»", "**«a**\n```js\nx\n```\n**b»**", "«a\n```js\nx\n```\nb»"],
    ["«```js\nx\n```»", "«```js\nx\n```»", "«```js\nx\n```»"],
    ["```\n«x»\n```", "```\n«x»\n```", "```\n«x»\n```"],
    ["```\nx¦\n```", "```\nx¦\n```", "```\nx¦\n```"],
    ["- ```js\n  x\n  ```\n«b»", "- ```js\n  x\n  ```\n**«b»**", "- ```js\n  x\n  ```\n«b»"],
    ["> ```\n> x\n«b»", "> ```\n> x\n**«b»**", "> ```\n> x\n«b»"],
    ["```\n> ```\n«x»\n```", "```\n> ```\n«x»\n```", "```\n> ```\n«x»\n```"],
    ["```a```\n«b»", "```a```\n**«b»**", "```a```\n«b»"],
  ])("leaves code blocks alone: %j", (input, once, twice) => {
    expect(run(input, "bold")).toBe(once);
    expect(run(once, "bold")).toBe(twice);
  });

  it.each(["- item", "# Title", "> quote", "- [ ] do it"])(
    "takes the format back when run twice from the start of %s",
    (line) => {
      for (const action of ["bold", "italic"] as const) {
        expect(run(run(`¦${line}`, action), action)).toBe(`¦${line}`);
      }
    },
  );

  it.each<[string, string]>([
    ["a `co¦de` b", "a @`co¦de`@ b"],
    ["a `two ¦ words` b", "a @`two ¦ words`@ b"],
    ["a `code¦` b", "a @`code¦`@ b"],
    ["a `«code»` b", "a @`«code»`@ b"],
    ["a «`code`» b", "a @«`code`»@ b"],
    ["a «b `co»de` c", "a @«b `co»de`@ c"],
    ["a ``co`¦de`` b", "a @``co`¦de``@ b"],
    ["`a\\` b `co¦de`", "`a\\` b @`co¦de`@"],
    ["a `**co¦de**` b", "a @`**co¦de**`@ b"],
    ["a `«two\nlines»` b", "a @`«two\nlines»`@ b"],
  ])("goes around inline code and back: %j", (plain, wrapped) => {
    for (const [action, mark] of [
      ["bold", "**"],
      ["italic", "*"],
    ] as const) {
      const formatted = wrapped.replaceAll("@", mark);
      expect(run(plain, action)).toBe(formatted);
      expect(active(formatted)).toContain(action);
      expect(run(formatted, action)).toBe(plain);
    }
  });

  it("keeps bold and italic around inline code apart", () => {
    expect(run("**`co¦de`**", "italic")).toBe("***`co¦de`***");
    expect(run("***`co¦de`***", "bold")).toBe("*`co¦de`*");
  });

  it("wraps each selected line behind its block marker", () => {
    expect(run("«- one\n\n> two»", "bold")).toBe("«- **one**\n\n> **two»**");
  });

  it("takes the format back on every line when all have it", () => {
    expect(run("«**one**\n**two**»", "bold")).toBe("«one\ntwo»");
  });
});

describe("headings", () => {
  it.each<[string, FormatAction, string]>([
    ["Ti¦tle", "heading-1", "# Ti¦tle"],
    ["# Ti¦tle", "heading-3", "### Ti¦tle"],
    ["### Ti¦tle", "heading-3", "Ti¦tle"],
    ["## Ti¦tle", "heading-none", "Ti¦tle"],
    ["Ti¦tle", "heading-none", "Ti¦tle"],
    ["¦", "heading-2", "## ¦"],
    ["  - [ ] do¦ it", "heading-2", "## do¦ it"],
    ["> qu¦ote", "heading-1", "> # qu¦ote"],
    ["#ta¦g", "heading-1", "# #ta¦g"],
    ["«one\n\n## two»", "heading-2", "## «one\n\n## two»"],
    ["«## one\n## two»", "heading-2", "«one\ntwo»"],
  ])("%s with %s", (input, action, expected) => {
    expect(run(input, action)).toBe(expected);
  });
});

describe("lists, tasks and quotes", () => {
  it.each<[string, FormatAction, string]>([
    ["it¦em", "bullet-list", "- it¦em"],
    ["- it¦em", "bullet-list", "it¦em"],
    ["  it¦em", "bullet-list", "  - it¦em"],
    ["  3. it¦em", "bullet-list", "  - it¦em"],
    ["- [x] it¦em", "bullet-list", "- it¦em"],
    ["* it¦em", "task", "* [ ] it¦em"],
    ["it¦em", "task", "- [ ] it¦em"],
    ["1. it¦em", "task", "- [ ] it¦em"],
    ["  - [x] it¦em", "task", "  it¦em"],
    ["> it¦em", "bullet-list", "> - it¦em"],
    ["¦", "bullet-list", "¦"],
    ["«a\n\n- b»", "bullet-list", "- «a\n\n- b»"],
    ["«- [x] a\nb»", "task", "«- [x] a\n- [ ] b»"],
    ["«a\n\n  b»", "quote", "> «a\n\n>   b»"],
    ["«> a\n> > b»", "quote", "«a\n> b»"],
    ["«a\n»b", "quote", "> «a\n»b"],
  ])("%s with %s", (input, action, expected) => {
    expect(run(input, action)).toBe(expected);
  });
});

describe("frontmatter", () => {
  const note = "---\ntitle: a\n---\nbody";

  it.each<FormatAction>(["bold", "italic", "heading-1", "bullet-list", "task", "quote"])(
    "is never changed by %s",
    (action) => {
      expect(applyFormat(note, 6, 6, action).changes).toEqual([]);
      const all = applyFormat(note, 0, note.length, action).changes;
      expect(all.length).toBeGreaterThan(0);
      expect(all.every((c) => c.from >= note.indexOf("body"))).toBe(true);
    },
  );
});

describe("activeFormats", () => {
  it("names what the selection or the cursor has", () => {
    expect(active("> - [ ] ***wo¦rd***")).toEqual(["bold", "italic", "quote", "task"]);
    expect(active("## Ti¦tle")).toEqual(["heading-2"]);
    expect(active("«- a\n- **b**»")).toEqual(["bullet-list"]);
    expect(active("¦- **item**")).toEqual(["bold", "bullet-list"]);
    expect(active("plain ¦")).toEqual([]);
  });
});

describe("link and wikilink", () => {
  it.each<[string, FormatAction, string]>([
    ["a «word» b", "link", "a [word](«url») b"],
    ["a «word » b", "link", "a [word](«url»)  b"],
    ["see «https://x.dev/a» now", "link", "see [¦](https://x.dev/a) now"],
    ["«HTTP://x.dev»", "link", "[¦](HTTP://x.dev)"],
    ["a ¦ b", "link", "a [¦](url) b"],
    ["a «Note» b", "wikilink", "a [[«Note»]] b"],
    ["a ¦ b", "wikilink", "a [[¦]] b"],
  ])("%s %s", (before, action, after) => expect(run(before, action)).toBe(after));
});

describe("callout", () => {
  it.each<[string, string]>([
    ["¦", "> [!note]\n> ¦"],
    ["a\n¦\nb", "a\n\n> [!note]\n> ¦\n\nb"],
    ["te¦xt\nmore", "text\n\n> [!note]\n> ¦\n\nmore"],
    ["o«ne\ntw»o", "> [!note]\n> one\n> two¦"],
    ["«one\n\ntwo\n»rest", "> [!note]\n> one\n>\n> two¦\n\nrest"],
    ["> q\n«text»", "> q\n\n> [!note]\n> text¦"],
  ])("%s", (before, after) => expect(run(before, "callout")).toBe(after));
});

describe("code block", () => {
  it.each<[string, string]>([
    ["¦", "```\n¦\n```"],
    ["text¦", "text\n\n```\n¦\n```"],
    ["a\n«one\ntwo»\nb", "a\n\n```\n«one\ntwo»\n```\n\nb"],
    ["«```js\nx\n```»", "````\n«```js\nx\n```»\n````"],
    ["«  `````\n»", "``````\n«  `````»\n``````\n"],
  ])("%s", (before, after) => expect(run(before, "code-block")).toBe(after));
});

describe("table", () => {
  const table = "| ¦ |  |\n| --- | --- |\n|  |  |";

  it.each<[string, string]>([
    ["¦", table],
    ["a\n¦\nb", `a\n\n${table}\n\nb`],
    ["a\n\n¦\n\nb", `a\n\n${table}\n\nb`],
    ["te¦xt\nmore", `text\n\n${table}\n\nmore`],
    ["«text»", `text\n\n${table}`],
  ])("%s", (before, after) => expect(run(before, "table")).toBe(after));
});

describe("inserts and the frontmatter", () => {
  it.each<[string, FormatAction, string]>([
    ["¦---\na: 1\n---\n", "link", "---\na: 1\n---\n[¦](url)"],
    ["---\na¦: 1\n---\ntext", "wikilink", "---\na: 1\n---\n[[¦]]text"],
    ["---\na: «1\n---\nte»xt", "wikilink", "---\na: 1\n---\n[[«te»]]xt"],
    ["---\na¦: 1\n---", "wikilink", "---\na: 1\n---\n[[¦]]"],
    ["---\na¦: 1\n---\n", "code-block", "---\na: 1\n---\n\n```\n¦\n```"],
    ["---\na¦: 1\n---", "table", "---\na: 1\n---\n\n| ¦ |  |\n| --- | --- |\n|  |  |"],
  ])("%s %s", (before, action, after) => expect(run(before, action)).toBe(after));
});

describe("belowFrontmatter", () => {
  it.each<[string, number, number, { from: number; to: number; insert: string }]>([
    ["text", 1, 2, { from: 1, to: 2, insert: "x" }],
    ["---\na: 1\n---\ntext", 0, 0, { from: 13, to: 13, insert: "x" }],
    ["---\na: 1\n---\ntext", 5, 15, { from: 13, to: 15, insert: "x" }],
    ["---\na: 1\n---", 0, 0, { from: 12, to: 12, insert: "\nx" }],
  ])("%j %i-%i", (text, from, to, change) =>
    expect(belowFrontmatter(text, from, to, "x")).toEqual(change),
  );
});

describe("several selections", () => {
  /** `[…]` marks a selection, `|` a cursor; the result is the text with the new ones marked. */
  const run = (marked: string, action: FormatAction) => {
    const ranges: { from: number; to: number }[] = [];
    let text = "";
    for (const part of marked.split(/(\{[^}]*\}|\|)/)) {
      if (part === "|") ranges.push({ from: text.length, to: text.length });
      else if (part.startsWith("{")) {
        const from = text.length;
        text += part.slice(1, -1);
        ranges.push({ from, to: text.length });
      } else text += part;
    }
    const { changes, selections } = applyFormats(text, ranges, action);
    let out = text;
    for (const c of [...changes].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
    for (const { from, to } of [...selections].reverse()) {
      out =
        from === to
          ? `${out.slice(0, from)}|${out.slice(from)}`
          : `${out.slice(0, from)}{${out.slice(from, to)}}${out.slice(to)}`;
    }
    return out;
  };

  it("puts bold on every selection and takes it back when all have it", () => {
    expect(run("{one} two {three}", "bold")).toBe("**{one}** two **{three}**");
    expect(run("**{one}** two **{three}**", "bold")).toBe("{one} two {three}");
    expect(run("wo|rd\n\noth|er", "italic")).toBe("*wo|rd*\n\n*oth|er*");
  });

  it("gives the format to those without it only", () => {
    expect(run("**{one}** {two}", "bold")).toBe("**{one}** **{two}**");
  });

  it("marks a word with two cursors once", () => {
    expect(run("w|or|d", "bold")).toBe("**w|or|d**");
    expect(run("**w|or|d**", "bold")).toBe("w|or|d");
  });

  it("puts one pair around selections of one word that touch", () => {
    expect(run("{ab}{cd}", "bold")).toBe("**{ab}{cd}**");
  });

  it("opens an empty pair at every cursor without a word", () => {
    expect(run("a |\nb |", "bold")).toBe("a **|**\nb **|**");
  });

  it("changes a line with two cursors once, and several lines together", () => {
    expect(run("o|n|e\ntwo\nthr|ee", "task")).toBe("- [ ] o|n|e\ntwo\n- [ ] thr|ee");
    expect(run("> a|\nb\n> c|", "quote")).toBe("a|\nb\nc|");
  });

  it("puts a wikilink or link around every selection", () => {
    expect(run("{one} and {two}", "wikilink")).toBe("[[{one}]] and [[{two}]]");
    expect(run("{one} and {two}", "link")).toBe("[one]({url}) and [two]({url})");
  });

  it("changes nothing for an insert of whole lines", () => {
    for (const action of ["callout", "table", "code-block"] as const) {
      expect(run("{one}\n\n{two}", action)).toBe("{one}\n\n{two}");
    }
  });

  it("shows a format only when every selection has it", () => {
    const both = [
      { from: 2, to: 2 },
      { from: 10, to: 10 },
    ];
    expect([...activeFormats("**one**\n\n**two**", both)]).toEqual(["bold"]);
    expect([...activeFormats("**one**\n\ntwo four", both)]).toEqual([]);
  });
});
