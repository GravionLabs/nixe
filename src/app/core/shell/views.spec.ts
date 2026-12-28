import { describe, expect, it } from "vitest";

import { DEFAULT_VIEW, VIEWS, availableViews, findView, isSidebarView, resolveView } from "./views";

describe("views registry", () => {
  it("declares every view once, with a label, an icon and a placement", () => {
    expect(new Set(VIEWS.map((v) => v.id)).size).toBe(VIEWS.length);
    for (const v of VIEWS) {
      expect(v.label).not.toBe("");
      expect(typeof v.icon).toBe("string");
      expect(["sidebar", "tab"]).toContain(v.placement);
    }
  });

  it("puts the views at the top, the actions at the bottom; outline and backlinks are not in it", () => {
    const top = VIEWS.filter((v) => v.position === "top").map((v) => v.id);
    expect(top).toEqual([
      "files",
      "search",
      "bookmarks",
      "links",
      "graph",
      "bases",
      "tasks",
      "tags",
      "git",
      "history",
      "scripts",
      "skills",
    ]);
    expect(VIEWS.filter((v) => v.position === "bottom").map((v) => v.id)).toEqual([
      "daily-note",
      "health",
      "settings",
    ]);
    expect(findView("command-palette")).toBeUndefined();
    expect(VIEWS.filter((v) => v.position === "top").every((v) => v.kind === "view")).toBe(true);
    expect(VIEWS.filter((v) => v.position === "bottom").every((v) => v.kind === "action")).toBe(
      true,
    );
    expect(findView("outline")).toBeUndefined();
    expect(findView("backlinks")).toBeUndefined();
  });

  it("fills the sidebar with files, search, bookmarks, bases, tasks, tags, Git and the note history; health is a tab, the rest are actions", () => {
    expect(VIEWS.filter((v) => isSidebarView(v.id)).map((v) => v.id)).toEqual([
      "files",
      "search",
      "bookmarks",
      "bases",
      "tasks",
      "tags",
      "git",
      "history",
      "scripts",
      "skills",
    ]);
    expect(findView("health")?.placement).toBe("tab");
    expect(findView("daily-note")?.kind).toBe("action");
    expect(findView("settings")?.command).toBe("open-settings");
  });

  it("opens the links as a tab with its command, in a vault only", () => {
    expect(findView("links")).toMatchObject({ placement: "tab", command: "show-links" });
    expect(isSidebarView("links")).toBe(false);
    expect(availableViews({ vault: true, git: false, desktop: true }).map((v) => v.id)).toContain(
      "links",
    );
    expect(
      availableViews({ vault: false, git: false, desktop: true }).map((v) => v.id),
    ).not.toContain("links");
  });

  it("opens the graph as a tab with its command, in a vault on the desktop only (#1227)", () => {
    expect(findView("graph")).toMatchObject({ placement: "tab", command: "show-graph" });
    expect(isSidebarView("graph")).toBe(false);
    const ids = (vault: boolean, desktop: boolean) =>
      availableViews({ vault, git: false, desktop }).map((v) => v.id);
    expect(ids(true, true)).toContain("graph");
    expect(ids(false, true)).not.toContain("graph");
    expect(ids(true, false)).not.toContain("graph");
  });

  it("offers the tasks below the bases in a vault, on every platform", () => {
    for (const desktop of [true, false]) {
      const ids = availableViews({ vault: true, git: false, desktop }).map((v) => v.id);
      expect(ids[ids.indexOf("bases") + 1]).toBe("tasks");
      expect(availableViews({ vault: false, git: false, desktop }).map((v) => v.id)).not.toContain(
        "tasks",
      );
    }
    expect(findView("tasks")?.shortcutCommand).toBe("show-tasks");
  });

  it("offers the tags right below the tasks, in a vault on the desktop only (#2105)", () => {
    const ids = (vault: boolean, desktop: boolean) =>
      availableViews({ vault, git: false, desktop }).map((v) => v.id);
    expect(ids(true, true)[ids(true, true).indexOf("tasks") + 1]).toBe("tags");
    expect(ids(false, true)).not.toContain("tags");
    expect(ids(true, false)).not.toContain("tags");
    expect(findView("tags")?.shortcutCommand).toBe("show-tags");
  });

  it("offers only what the vault allows", () => {
    const ids = (vault: boolean, git: boolean) =>
      availableViews({ vault, git, desktop: true }).map((v) => v.id);
    expect(ids(false, false)).toEqual(["files", "settings"]);
    expect(ids(true, false)).toContain("bookmarks");
    expect(ids(true, false)).toContain("bases");
    expect(ids(true, false)).not.toContain("git");
    expect(ids(true, false)).not.toContain("history");
    expect(ids(true, true)).toContain("history");
    expect(ids(true, true)).toContain("git");
  });

  it("offers the scripts in a vault on the desktop only", () => {
    const ids = (vault: boolean, desktop: boolean) =>
      availableViews({ vault, git: false, desktop }).map((v) => v.id);
    expect(ids(true, true)).toContain("scripts");
    expect(ids(false, true)).not.toContain("scripts");
    expect(ids(true, false)).not.toContain("scripts");
    expect(resolveView("scripts", { vault: true, git: false, desktop: false })).toBe(DEFAULT_VIEW);
  });

  it("offers the skills in a vault on the desktop only", () => {
    const ids = (vault: boolean, desktop: boolean) =>
      availableViews({ vault, git: false, desktop }).map((v) => v.id);
    expect(ids(true, true)).toContain("skills");
    expect(ids(false, true)).not.toContain("skills");
    expect(ids(true, false)).not.toContain("skills");
    expect(resolveView("skills", { vault: true, git: false, desktop: false })).toBe(DEFAULT_VIEW);
  });

  it("resolves an unknown or unavailable view to the files", () => {
    expect(resolveView("search", { vault: true, git: false, desktop: true })).toBe("search");
    expect(resolveView("git", { vault: true, git: false, desktop: true })).toBe(DEFAULT_VIEW);
    expect(resolveView("search", { vault: false, git: false, desktop: true })).toBe(DEFAULT_VIEW);
    expect(resolveView("nope", { vault: true, git: true, desktop: true })).toBe(DEFAULT_VIEW);
    expect(resolveView("health", { vault: true, git: true, desktop: true })).toBe(DEFAULT_VIEW);
  });
});
