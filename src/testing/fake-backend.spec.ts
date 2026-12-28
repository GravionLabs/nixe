import { beforeEach, describe, expect, it } from "vitest";

import { backend } from "../app/core/file/backend";
import { fakeBackend } from "./fake-backend";
import type { FakeBackend } from "./fake-backend";

describe("fakeBackend", () => {
  let fake: FakeBackend;
  beforeEach(() => (fake = fakeBackend()));

  it("answers a method by its name", async () => {
    fake.answer({ findWikiRoot: async (path) => `${path}/root` });
    await expect(backend.findWikiRoot("/v")).resolves.toBe("/v/root");
    expect(backend.findWikiRoot).toHaveBeenCalledWith("/v");
    expect(() => fake.verify()).not.toThrow();
  });

  it("rejects a method without an answer by name and lists it", async () => {
    await expect(backend.watchFile("/v/a.md")).rejects.toThrow("no answer for backend.watchFile");
    expect(fake.missing).toEqual(["watchFile"]);
    expect(() => fake.verify()).toThrow("no answer for watchFile");
  });

  it("forgets the answers and calls of the fake before", async () => {
    fake.answer({ watchFile: async () => undefined });
    await backend.watchFile("/v/a.md");
    fake = fakeBackend();
    expect(backend.watchFile).not.toHaveBeenCalled();
    await expect(backend.watchFile("/v/a.md")).rejects.toThrow("no answer");
  });

  it("reads the files in memory, also after a change of the map", async () => {
    const files = fake.useFiles({ "/v/a.md": "# A" });
    await expect(backend.readTextFile("/v/a.md")).resolves.toBe("# A");
    files.set("/v/a.md", "");
    await expect(backend.readTextFile("/v/a.md")).resolves.toBe("");
    await expect(backend.pathExists("/v/a.md")).resolves.toBe(true);
    files.delete("/v/a.md");
    await expect(backend.pathExists("/v/a.md")).resolves.toBe(false);
    await expect(backend.readTextFile("/v/a.md")).rejects.toMatchObject({ code: "not-found" });
  });

  it("creates a file once", async () => {
    const files = fake.useFiles();
    await backend.createFile("/v/new.md");
    expect(files.get("/v/new.md")).toBe("");
    files.set("/v/new.md", "typed");
    await expect(backend.createFile("/v/new.md")).rejects.toMatchObject({
      code: "already-exists",
    });
    expect(files.get("/v/new.md")).toBe("typed");
  });

  it("writes and replaces a text", async () => {
    const files = fake.useFiles();
    await backend.writeTextFile("/v/a.md", "one");
    await backend.replaceTextFile("/v/a.md", "one", "two");
    expect(files.get("/v/a.md")).toBe("two");
  });

  it("refuses to replace a changed or a missing text, as the core does", async () => {
    const files = fake.useFiles({ "/v/a.md": "changed" });
    await expect(backend.replaceTextFile("/v/a.md", "old", "new")).rejects.toMatchObject({
      detail: "/v/a.md: the note changed on disk; nothing was written",
    });
    expect(files.get("/v/a.md")).toBe("changed");
    await expect(backend.replaceTextFile("/v/b.md", "old", "new")).rejects.toMatchObject({
      code: "not-found",
    });
    expect(files.has("/v/b.md")).toBe(false);
  });
});
