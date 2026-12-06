import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { isMarkdownPath } from "../markdown/paths";
import { noteMetadata } from "./plugin-metadata";

const names = (text: string) => {
  const { links, embeds, tags, headings } = noteMetadata(text);
  return {
    links: links?.map((l) => l.link),
    embeds: embeds?.map((l) => l.link),
    tags: tags?.map((t) => t.tag),
    headings: headings?.map((h) => h.heading),
  };
};

describe("noteMetadata", () => {
  it("returns headings, links, tags and frontmatter with their positions", () => {
    const text = "---\ntitle: T\ncount: 2\n---\n# One\n\nSee [[Note#Top|it]] and #todo\n";
    const meta = noteMetadata(text);
    expect(meta.frontmatter).toEqual({ title: "T", count: 2 });
    expect(meta.frontmatterPosition).toEqual({
      start: { line: 0, col: 0, offset: 0 },
      end: { line: 3, col: 3, offset: 25 },
    });
    expect(meta.headings).toEqual([
      {
        heading: "One",
        level: 1,
        position: {
          start: { line: 4, col: 0, offset: 26 },
          end: { line: 4, col: 5, offset: 31 },
        },
      },
    ]);
    expect(meta.links).toEqual([
      {
        link: "Note#Top",
        original: "[[Note#Top|it]]",
        displayText: "it",
        position: {
          start: { line: 6, col: 4, offset: 37 },
          end: { line: 6, col: 19, offset: 52 },
        },
      },
    ]);
    expect(meta.tags).toEqual([
      {
        tag: "#todo",
        position: {
          start: { line: 6, col: 24, offset: 57 },
          end: { line: 6, col: 29, offset: 62 },
        },
      },
    ]);
    expect(meta.embeds).toBeUndefined();
  });

  it.each([
    ["CRLF", "---\r\na: 1\r\n---\r\n# One `c`\r\n\r\n[[N]] #t\r\n"],
    ["a byte order mark", "\ufeff# One `c`\n[[N]] #t"],
    ["characters outside the BMP", "😀 😀\n# One `c`\n😀 [[N]] 😀 #t"],
  ])("has offsets that name the source with %s", (_, text) => {
    const meta = noteMetadata(text);
    const source = (p: { start: { offset: number }; end: { offset: number } }) =>
      text.slice(p.start.offset, p.end.offset);
    expect(meta.headings?.map((h) => source(h.position))).toEqual(["# One `c`"]);
    expect(meta.headings?.[0]?.heading).toBe("One `c`");
    expect(meta.links?.map((l) => source(l.position))).toEqual(["[[N]]"]);
    expect(meta.tags?.map((t) => source(t.position))).toEqual(["#t"]);
  });

  it("reads links of all kinds in their order", () => {
    expect(
      names(
        "[a](x%20y.md#h) [[b]] ![[c.png|100]] ![d](d.png) [e](<f g.md>) [w](https://x.y/#z) [h](#top) [[#t]]\n| [[g\\|G]] | [[_TOC_]] |",
      ),
    ).toEqual({
      links: ["x y.md#h", "b", "f g.md", "#top", "#t", "g"],
      embeds: ["c.png", "d.png"],
      tags: undefined,
      headings: undefined,
    });
  });

  it("skips code and comments", () => {
    const text = [
      "`[[a]] #a` ``# ` [[b]]``",
      "```js",
      "# c",
      "~~~",
      "[[c]]",
      "```",
      "- ~~~",
      "  #d",
      "  ~~~",
      "%% [[e]] %% [[yes]]",
      "%%",
      "# f",
      "%%",
      "# Last",
    ].join("\n");
    expect(names(text)).toEqual({
      links: ["yes"],
      embeds: undefined,
      tags: undefined,
      headings: ["Last"],
    });
  });

  it("takes only valid tags and headings", () => {
    expect(
      names("#a/b- #2026 #x2 a#no #a//b (#ü)\n#NoHeading\n####### seven\n## Sub ##\n#"),
    ).toEqual({
      links: undefined,
      embeds: undefined,
      tags: ["#a/b", "#x2", "#ü", "#NoHeading"],
      headings: ["Sub"],
    });
  });

  it("is empty for an empty note and has no frontmatter when its YAML is invalid", () => {
    expect(noteMetadata("")).toEqual({});
    expect(noteMetadata("---\na: [\n---\n# H").frontmatter).toBeUndefined();
    expect(names("---\na: [\n---\n# H").headings).toEqual(["H"]);
  });

  // The same expectations as the Rust extractor and the renderer (meta-fixture.spec.ts).
  it.each(readdirSync("fixtures/vault").filter((n) => n.endsWith(".md")))(
    "agrees with the index on %s",
    (note) => {
      interface Expected {
        headings: { level: number; text: string }[];
        links: { target: string; embed: boolean }[];
        markdownLinks: { target: string }[];
      }
      const expected = JSON.parse(
        readFileSync(`fixtures/vault/.meta/${note}.json`, "utf8"),
      ) as Expected;
      const meta = noteMetadata(readFileSync(`fixtures/vault/${note}`, "utf8"));
      expect(meta.headings?.map((h) => ({ level: h.level, text: h.heading })) ?? []).toEqual(
        expected.headings,
      );
      const target = (l: { link: string }) => l.link.split("#")[0]!;
      const wiki = (l: { original: string }) => l.original.includes("[[");
      const links = meta.links ?? [];
      expect(links.filter(wiki).map(target)).toEqual(
        expected.links.filter((l) => !l.embed).map((l) => l.target),
      );
      expect((meta.embeds ?? []).filter(wiki).map(target)).toEqual(
        expected.links.filter((l) => l.embed).map((l) => l.target),
      );
      expect(
        links
          .filter((l) => !wiki(l))
          .map(target)
          .filter(isMarkdownPath),
      ).toEqual(expected.markdownLinks.map((l) => l.target));
    },
  );
});
