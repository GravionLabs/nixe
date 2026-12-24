import { readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseWikilinkTarget, resolveMarkdownPath, resolveWikilink } from "./wikilink-resolver";

const files = [
  "Index.md",
  "Note.md",
  "folder/Deep.md",
  "folder/Twin.md",
  "Twin.md",
  "a/Same.md",
  "b/Same.md",
  "img/pic.png",
];

/** The files of `fixtures/vault/` (vault-relative, without dot folders), as the Rust tests see them. */
function vaultFiles(dir = ""): string[] {
  return readdirSync(`fixtures/vault/${dir}`, { withFileTypes: true }).flatMap((e) =>
    e.name.startsWith(".")
      ? []
      : e.isDirectory()
        ? vaultFiles(`${dir}${e.name}/`)
        : [`${dir}${e.name}`],
  );
}
const fixture = vaultFiles();

describe("parseWikilinkTarget", () => {
  it("splits note, heading and block", () => {
    expect(parseWikilinkTarget("Note")).toEqual({ note: "Note", heading: null, block: null });
    expect(parseWikilinkTarget("Note#Head er")).toEqual({
      note: "Note",
      heading: "Head er",
      block: null,
    });
    expect(parseWikilinkTarget("Note#^b1")).toEqual({ note: "Note", heading: null, block: "b1" });
    expect(parseWikilinkTarget("#Only")).toEqual({ note: "", heading: "Only", block: null });
  });
});

describe("resolveWikilink", () => {
  it("resolves by basename, with or without extension", () => {
    expect(resolveWikilink("Note", files)).toBe("Note.md");
    expect(resolveWikilink("Note.md", files)).toBe("Note.md");
    expect(resolveWikilink("Deep", files)).toBe("folder/Deep.md");
  });
  it("ignores heading and block", () => {
    expect(resolveWikilink("Note#Heading", files)).toBe("Note.md");
    expect(resolveWikilink("Note#^b", files)).toBe("Note.md");
  });
  it("resolves paths, exact first", () => {
    expect(resolveWikilink("folder/Deep", files)).toBe("folder/Deep.md");
    expect(resolveWikilink("folder/Twin", files)).toBe("folder/Twin.md");
    expect(resolveWikilink("Twin", files)).toBe("Twin.md");
  });
  it("is case-insensitive", () => {
    expect(resolveWikilink("note", files)).toBe("Note.md");
    expect(resolveWikilink("FOLDER/deep", files)).toBe("folder/Deep.md");
  });
  it("returns null for ambiguous and missing targets", () => {
    expect(resolveWikilink("Same", files)).toBeNull();
    expect(resolveWikilink("Missing", files)).toBeNull();
    expect(resolveWikilink("#Heading", files)).toBeNull();
  });
  it("resolves non-markdown files by full name", () => {
    expect(resolveWikilink("pic.png", files)).toBe("img/pic.png");
  });
  it.each([
    ["U\u0308bersicht", "\u00dcbersicht"],
    ["\u00dcbersicht", "U\u0308bersicht"],
  ])("finds the file %j for the link %j (NFC/NFD), returning the stored path", (stored, typed) => {
    for (const file of [`${stored}.md`, `a/${stored}.md`]) {
      expect(resolveWikilink(typed, [file])).toBe(file);
      expect(resolveWikilink(typed.toLowerCase(), [file], "S.md")).toBe(file);
    }
  });
  it("matches a source folder and a typed path across NFC and NFD", () => {
    const nfd = ["U\u0308/Note.md", "b/Note.md"];
    expect(resolveWikilink("Note", nfd, "\u00dc/S.md")).toBe("U\u0308/Note.md");
    expect(resolveWikilink("./Note", nfd, "\u00dc/S.md")).toBe("U\u0308/Note.md");
  });
  it("prefers the typed bytes when both forms exist", () => {
    const both = ["\u00dc.md", "U\u0308.md"];
    expect(resolveWikilink("\u00dc", both)).toBe("\u00dc.md");
    expect(resolveWikilink("U\u0308", both)).toBe("U\u0308.md");
    expect(resolveWikilink("\u00fc", both)).toBeNull();
  });
});

describe("resolveWikilink, the lookup of a file list", () => {
  it("normalizes each file name once for many links, not once per link", () => {
    const many = Array.from({ length: 2000 }, (_, i) => `folder${i % 20}/note${i}.md`);
    const names = new Set(many);
    const normalize = vi.spyOn(String.prototype, "normalize");
    try {
      for (let i = 0; i < 200; i++)
        expect(resolveWikilink(`note${i}`, many, "folder0/note0.md")).toBe(many[i]);
      const ofFiles = normalize.mock.contexts.filter((name) => names.has(String(name)));
      expect(ofFiles).toHaveLength(many.length);
    } finally {
      normalize.mockRestore();
    }
  });

  it("gives new results for a new list: a file created, renamed or deleted", () => {
    const before = ["a/Old.md"];
    expect(resolveWikilink("New", before)).toBeNull();
    expect(resolveWikilink("New", [...before, "New.md"])).toBe("New.md");
    expect(resolveWikilink("Old", before)).toBe("a/Old.md");
    const renamed = ["a/New.md"];
    expect(resolveWikilink("Old", renamed)).toBeNull();
    expect(resolveWikilink("New", renamed)).toBe("a/New.md");
    expect(resolveWikilink("New", [])).toBeNull();
  });
});

// The same cases as the Rust tests of `vault/resolve.rs` (`Resolver::resolve_from`), so the
// reading view, embeds, link preview and mind map agree with the index (#1610, #1672).
describe("resolveWikilink from a source note, over fixtures/vault/", () => {
  const from = (target: string) => resolveWikilink(target, fixture, "folder/Relative.md");

  it("resolves a target with dot segments from the folder of the source", () => {
    expect(from("./Twin")).toBe("folder/Twin.md");
    expect(from("../Note")).toBe("Note.md");
    expect(from("../other/Twin#Twin")).toBe("other/Twin.md");
    expect(from("./deep.MD")).toBe("folder/Deep.md");
  });

  it("resolves no dot-segment target without a source", () => {
    expect(resolveWikilink("../Note", fixture)).toBeNull();
    expect(resolveWikilink("./Twin", fixture)).toBeNull();
  });

  it("looks only in the source folder for a dot-segment target, and never above the root", () => {
    expect(from("./Index")).toBeNull();
    expect(from("../../Note")).toBeNull();
  });

  it("starts a target without dot segments at the root", () => {
    expect(from("Note")).toBe("Note.md");
    expect(from("folder/Note")).toBe("folder/Note.md");
  });

  it("resolves an ambiguous name to the nearest file", () => {
    expect(from("Twin")).toBe("folder/Twin.md");
    expect(resolveWikilink("twin", fixture, "other/Twin.md")).toBe("other/Twin.md");
  });

  it("resolves an ambiguous name to nothing when two files are as near", () => {
    expect(resolveWikilink("Twin", fixture, "Index.md")).toBeNull();
    expect(resolveWikilink("Twin", fixture)).toBeNull();
  });

  it("counts folder steps up to the common folder and down", () => {
    const deep = ["a/b/X.md", "a/c/d/X.md", "e/X.md"];
    expect(resolveWikilink("X", deep, "a/b/c/S.md")).toBe("a/b/X.md");
    expect(resolveWikilink("X", deep, "a/c/S.md")).toBe("a/c/d/X.md");
    expect(resolveWikilink("X", deep, "S.md")).toBe("e/X.md");
  });

  it("prefers an exact path over a nearer basename", () => {
    expect(resolveWikilink("Twin", ["Twin.md", "a/Twin.md"], "a/S.md")).toBe("Twin.md");
  });

  it("resolves an unambiguous name anywhere in the vault", () => {
    expect(from("Deep")).toBe("folder/Deep.md");
    expect(from("image.svg")).toBe("assets/image.svg");
    expect(from("doc.pdf#page=2")).toBe("assets/doc.pdf");
    expect(from("Missing")).toBeNull();
    expect(from("#Heading")).toBeNull();
  });
});

// The cases of the Rust test `a_markdown_link_prefers_the_sibling_over_the_root`
// (`Resolver::resolve_markdown_from`), against the vault list alone, without a disk check (#1834).
describe("resolveMarkdownPath, over fixtures/vault/", () => {
  const md = (path: string, source = "folder/Relative.md") =>
    resolveMarkdownPath(path, fixture, source);

  it("prefers the file in the folder of the source over the one at the root", () => {
    expect(md("Note.md")).toBe("folder/Note.md");
    expect(md("/Note.md")).toBe("Note.md");
    expect(md("../Note.md")).toBe("Note.md");
    expect(md("./Deep.md")).toBe("folder/Deep.md");
    expect(md("Note.md", "Index.md")).toBe("Note.md");
  });

  it("finds a name that is not in the folder anywhere, the nearest of several", () => {
    expect(md("Index.md")).toBe("Index.md");
    expect(md("Twin.md", "other/X.md")).toBe("other/Twin.md");
  });

  it("looks only in the source folder for a dot-segment path, and never above the root", () => {
    expect(md("./Index.md")).toBeNull();
    expect(md("../../Note.md")).toBeNull();
  });
});
