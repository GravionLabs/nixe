import { describe, expect, it } from "vitest";

import {
  folderBase,
  noteFromLinkTarget,
  planMove,
  remapPath,
  renamedName,
  topLevelPaths,
  uniqueName,
} from "./file-ops";

describe("uniqueName", () => {
  it("uses the plain name when it is free", () => {
    expect(uniqueName(["a.md"], "Untitled", ".md")).toBe("Untitled.md");
  });

  it("numbers a taken name, ignoring case", () => {
    expect(uniqueName(["untitled.md"], "Untitled", ".md")).toBe("Untitled 1.md");
    expect(uniqueName(["Untitled.md", "Untitled 1.md"], "Untitled", ".md")).toBe("Untitled 2.md");
    expect(uniqueName(["Untitled"], "Untitled", "")).toBe("Untitled 1");
  });
});

describe("noteFromLinkTarget", () => {
  it("appends .md and keeps a folder part", () => {
    expect(noteFromLinkTarget("Foo")).toEqual({ folder: "", name: "Foo.md" });
    expect(noteFromLinkTarget("a/b/Foo")).toEqual({ folder: "a/b", name: "Foo.md" });
    expect(noteFromLinkTarget("Foo.md")).toEqual({ folder: "", name: "Foo.md" });
  });

  it("ignores a heading or block part", () => {
    expect(noteFromLinkTarget("Foo#Bar")).toEqual({ folder: "", name: "Foo.md" });
    expect(noteFromLinkTarget("a/Foo#^abc")).toEqual({ folder: "a", name: "Foo.md" });
    expect(noteFromLinkTarget("#Heading")).toBeNull();
  });

  it("drops invalid characters and path escapes", () => {
    expect(noteFromLinkTarget("../../etc/Foo?")).toEqual({ folder: "etc", name: "Foo.md" });
    expect(noteFromLinkTarget("Foo|bar")).toEqual({ folder: "", name: "Foobar.md" });
    expect(noteFromLinkTarget("..")).toBeNull();
    expect(noteFromLinkTarget("  ")).toBeNull();
  });
});

describe("noteFromLinkTarget with the note of the link", () => {
  it("leads a ./ or ../ target from the folder of that note", () => {
    const from = "a/b/Note.md";
    expect(noteFromLinkTarget("../New", from)).toEqual({
      folder: "a",
      name: "New.md",
      relative: true,
    });
    expect(noteFromLinkTarget("./New#Part", from)).toMatchObject({ folder: "a/b", name: "New.md" });
    expect(noteFromLinkTarget("..\\..\\c/New", from)).toMatchObject({ folder: "c" });
    expect(noteFromLinkTarget("../../New", from)).toMatchObject({ folder: "", relative: true });
  });

  it("keeps the folders of the note as they are and cleans the target only", () => {
    expect(noteFromLinkTarget("./s?/New|", "x [old]/Note.md")).toMatchObject({
      folder: "x [old]/s",
      name: "New.md",
    });
  });

  it("is outside for a target that leaves the vault or a note outside of it", () => {
    expect(noteFromLinkTarget("../New", "Note.md")).toBe("outside");
    expect(noteFromLinkTarget("../../../New", "a/b/Note.md")).toBe("outside");
    expect(noteFromLinkTarget("./New", null)).toBe("outside");
  });

  it("names no note for a target of folders only", () => {
    expect(noteFromLinkTarget("..", "a/b/Note.md")).toBeNull();
    expect(noteFromLinkTarget("../?", "a/b/Note.md")).toBeNull();
  });

  it("reads a target without ./ or ../ as before", () => {
    expect(noteFromLinkTarget("c/New", "a/b/Note.md")).toEqual({ folder: "c", name: "New.md" });
    expect(noteFromLinkTarget("New", null)).toEqual({ folder: "", name: "New.md" });
  });
});

describe("renamedName", () => {
  it("keeps the extension of a note when none is typed", () => {
    expect(renamedName("a.md", "b")).toBe("b.md");
    expect(renamedName("a.md", "b.txt")).toBe("b.txt");
    expect(renamedName("folder", "other")).toBe("other");
  });

  it("refuses empty names and separators", () => {
    expect(renamedName("a.md", "  ")).toBeNull();
    expect(renamedName("a.md", "x/y")).toBeNull();
    expect(renamedName("a.md", "..")).toBeNull();
  });

  it.each(["#", "^", "[", "]"])("refuses a new name with %s", (c) => {
    for (const old of ["a.md", "image.png", "folder"])
      expect(() => renamedName(old, `x ${c} y`)).toThrow("cannot contain #, ^, [ or ]");
  });

  it("keeps an existing name with such a character and renames it to a valid one", () => {
    expect(renamedName("C#.md", "C#")).toBe("C#.md");
    expect(renamedName("C# [x]^.md", "CSharp")).toBe("CSharp.md");
  });
});

describe("remapPath", () => {
  it("moves the path itself and what lies below it", () => {
    expect(remapPath("/v/a", "/v/a", "/v/b")).toBe("/v/b");
    expect(remapPath("/v/a/x.md", "/v/a", "/v/b")).toBe("/v/b/x.md");
    expect(remapPath("/v/ab/x.md", "/v/a", "/v/b")).toBe("/v/ab/x.md");
  });
});

describe("topLevelPaths and planMove", () => {
  it("drops entries inside another selected folder", () => {
    expect(topLevelPaths(["/v/a", "/v/a/x.md", "/v/ab.md", "/v/a"])).toEqual(["/v/a", "/v/ab.md"]);
  });

  it("plans the moves into a folder and leaves entries already there", () => {
    expect(planMove(["/v/a.md", "/v/d/b.md", "/v/e"], "/v/d")).toEqual([
      { from: "/v/a.md", to: "/v/d/a.md" },
      { from: "/v/e", to: "/v/d/e" },
    ]);
  });

  it("refuses a folder into itself or below itself", () => {
    expect(() => planMove(["/v/a"], "/v/a")).toThrow(/into itself/);
    expect(() => planMove(["/v/a"], "/v/a/b")).toThrow(/into itself/);
  });

  it("refuses two entries with the same name", () => {
    expect(() => planMove(["/v/x/n.md", "/v/y/N.md"], "/v/d")).toThrow(/more than one/);
  });
});

describe("folderBase (#1020)", () => {
  it("filters to the folder and orders the name and the properties", () => {
    expect(folderBase("Books/Fiction", ["status", "due date"])).toBe(
      'filters: file.inFolder("Books/Fiction")\nviews:\n  - type: table\n    name: Table\n    order:\n      - file.name\n      - status\n      - due date\n',
    );
  });

  it("shows only the name of a folder without properties", () => {
    expect(folderBase("Empty", [])).toContain("order:\n      - file.name\n");
  });

  it("quotes what YAML would misread", () => {
    expect(folderBase("a: b", ["x: y", "true"])).toContain('filters: "file.inFolder(\\"a: b\\")"');
    expect(folderBase("a", ["x: y", "true"])).toContain('- "x: y"\n      - "true"');
  });
});
