import { describe, expect, it } from "vitest";
import {
  classifyHref,
  localCandidates,
  nameVariants,
  resolveLocalLink,
  resolveVaultLink,
} from "./link-resolver";
import { dirname, joinPath } from "./paths";

describe("classifyHref", () => {
  it("classifies anchors, external and local links", () => {
    expect(classifyHref("#abschnitt-2")).toEqual({ kind: "anchor", anchor: "abschnitt-2" });
    expect(classifyHref("https://example.com")).toEqual({
      kind: "external",
      url: "https://example.com",
    });
    expect(classifyHref("mailto:a@b.de")).toEqual({ kind: "external", url: "mailto:a@b.de" });
    expect(classifyHref("./other.md#sec")).toEqual({
      kind: "local",
      path: "./other.md",
      anchor: "sec",
    });
    expect(classifyHref("/Parent/Child-Page")).toEqual({
      kind: "local",
      path: "/Parent/Child-Page",
      anchor: null,
    });
    expect(classifyHref("C:/docs/a.md")).toEqual({
      kind: "local",
      path: "C:/docs/a.md",
      anchor: null,
    });
  });

  it("ignores unsafe or empty links", () => {
    expect(classifyHref("javascript:alert(1)")).toEqual({ kind: "none" });
    expect(classifyHref("")).toEqual({ kind: "none" });
    expect(classifyHref(null)).toEqual({ kind: "none" });
  });

  it("handles file:// URLs", () => {
    expect(classifyHref("file:///Users/me/a%20b.md")).toEqual({
      kind: "local",
      path: "/Users/me/a b.md",
      anchor: null,
      fileUrl: true,
    });
    expect(classifyHref("file:///C:/x.md")).toEqual({
      kind: "local",
      path: "C:/x.md",
      anchor: null,
      fileUrl: true,
    });
  });
});

describe("nameVariants (Azure DevOps encoding)", () => {
  it("maps hyphens to spaces and %2D to hyphens", () => {
    expect(nameVariants("Getting-Started")).toEqual(["Getting-Started", "Getting Started"]);
    expect(nameVariants("Q%2DA-Session")).toEqual(["Q-A-Session", "Q-A Session", "Q%2DA-Session"]);
    expect(nameVariants("plain%20name")).toEqual(["plain name", "plain%20name"]);
  });
});

describe("resolveLocalLink", () => {
  const ctx = { currentFile: "/wiki/Architektur/Overview.md", wikiRoot: "/wiki" };

  it("builds candidates in priority order", () => {
    expect(localCandidates("../Home", ctx)).toEqual(["/wiki/Home.md", "/wiki/Home"]);
    expect(localCandidates("/Architektur/Data-Flow", ctx)).toEqual([
      "/wiki/Architektur/Data-Flow.md",
      "/wiki/Architektur/Data-Flow",
      "/wiki/Architektur/Data Flow.md",
      "/wiki/Architektur/Data Flow",
      "/Architektur/Data-Flow.md",
      "/Architektur/Data-Flow",
      "/Architektur/Data Flow.md",
      "/Architektur/Data Flow",
    ]);
  });

  it("resolves the first existing candidate", async () => {
    const files = new Set([
      "/wiki/Architektur/Data Flow.md",
      "/wiki/img/logo.png",
      "/wiki/Q%2DA.md",
    ]);
    const exists = async (p: string) => files.has(p);
    expect(await resolveLocalLink("/Architektur/Data-Flow", { ...ctx, exists })).toBe(
      "/wiki/Architektur/Data Flow.md",
    );
    expect(await resolveLocalLink("../img/logo.png", { ...ctx, exists })).toBe(
      "/wiki/img/logo.png",
    );
    expect(await resolveLocalLink("/Q%2DA", { ...ctx, exists })).toBe("/wiki/Q%2DA.md");
    expect(await resolveLocalLink("Missing", { ...ctx, exists })).toBeNull();
  });

  it("falls back to real absolute paths", async () => {
    const exists = async (p: string) => p === "/Users/me/notes.md";
    expect(await resolveLocalLink("/Users/me/notes.md", { ...ctx, exists })).toBe(
      "/Users/me/notes.md",
    );
  });
});

// The cases of the Rust tests of `resolve_markdown_from` (`vault/resolve.rs`, `fixtures/vault/`).
describe("resolveLocalLink in a vault", () => {
  const files = [
    "Index.md",
    "Note.md",
    "assets/img.png",
    "folder/Deep.md",
    "folder/Note.md",
    "folder/Relative.md",
    "folder/Twin.md",
    "other/Twin.md",
    "x/New.md",
  ];
  const onDisk = new Set(files.map((f) => `/v/${f}`));
  const open = (link: string, from = "folder/Relative.md") =>
    resolveLocalLink(link, {
      currentFile: `/v/${from}`,
      wikiRoot: "/v",
      exists: async (p) => onDisk.has(p),
      vault: { root: "/v", files },
    });

  it.each([
    ["Note.md", "/v/folder/Note.md"],
    ["/Note.md", "/v/Note.md"],
    ["../Note.md", "/v/Note.md"],
    ["./Deep.md", "/v/folder/Deep.md"],
    ["Index.md", "/v/Index.md"],
    ["./Index.md", null],
    ["../../Note.md", null],
  ])("resolves %s from folder/Relative.md", async (link, expected) => {
    expect(await open(link)).toBe(expected);
  });

  it("takes the root note from the root and the nearest of several", async () => {
    expect(await open("Note.md", "Index.md")).toBe("/v/Note.md");
    expect(await open("Twin.md", "other/X.md")).toBe("/v/other/Twin.md");
    expect(await open("Twin.md", "Index.md")).toBeNull();
  });

  it("finds a note and an image of another folder by name", async () => {
    expect(await open("New.md")).toBe("/v/x/New.md");
    expect(await open("new")).toBe("/v/x/New.md");
    expect(await open("img.png")).toBe("/v/assets/img.png");
    expect(resolveVaultLink("img%2Epng", "/v/folder/Relative.md", { root: "/v", files })).toBe(
      "/v/assets/img.png",
    );
  });

  it("searches nothing outside the vault", async () => {
    const vault = { root: "/v", files };
    expect(resolveVaultLink("img.png", "/elsewhere/a.md", vault)).toBeNull();
    expect(resolveVaultLink("C:/assets/img.png", "/v/Index.md", vault)).toBeNull();
    expect(await open("missing.png")).toBeNull();
  });

  it("opens nothing that the list names and the disk has not", async () => {
    const vault = { root: "/v", files: ["x/Gone.md"] };
    const ctx = { currentFile: "/v/a.md", wikiRoot: "/v", exists: async () => false, vault };
    expect(await resolveLocalLink("Gone.md", ctx)).toBeNull();
  });
});

describe("paths", () => {
  it("normalizes POSIX and Windows paths", () => {
    expect(joinPath("/a/b", "../c", "./d.md")).toBe("/a/c/d.md");
    expect(joinPath("C:\\docs\\wiki", "..\\x.md")).toBe("C:/docs/x.md");
    expect(joinPath("/", "..", "a")).toBe("/a");
    expect(dirname("C:/x.md")).toBe("C:/");
    expect(dirname("/x.md")).toBe("/");
  });
});
