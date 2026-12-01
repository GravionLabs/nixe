import { describe, expect, it } from "vitest";

import { locateInRoots, positionKey } from "./reading-root";

describe("locateInRoots", () => {
  const extras = [
    { name: "Books", dirPath: "/books/" },
    { name: "Deep", dirPath: "/books/deep" },
    { name: "None", dirPath: null },
  ];

  it("names a document of the vault by the vault folder", () => {
    expect(locateInRoots("/home/me/Vault/a/b.pdf", "/home/me/Vault", extras)).toEqual({
      root: "Vault",
      rel: "a/b.pdf",
    });
  });

  it("takes the deepest further root and ignores a trailing slash", () => {
    expect(locateInRoots("/books/x.pdf", null, extras)).toEqual({ root: "Books", rel: "x.pdf" });
    expect(locateInRoots("/books/deep/y.pdf", null, extras)).toEqual({
      root: "Deep",
      rel: "y.pdf",
    });
  });

  it("reads backslashes as slashes", () => {
    expect(locateInRoots("C:\\V\\a\\b.pdf", "C:\\V", [])).toEqual({ root: "V", rel: "a/b.pdf" });
  });

  it("gives null outside every root, also for a root name prefix", () => {
    expect(locateInRoots("/elsewhere/a.pdf", "/home/me/Vault", extras)).toBeNull();
    expect(locateInRoots("/booksX/a.pdf", null, extras)).toBeNull();
  });

  it("keys a position by root and path", () => {
    expect(positionKey("Books", "a/b.pdf")).toBe("Books:a/b.pdf");
  });
});
