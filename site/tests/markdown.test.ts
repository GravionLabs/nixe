import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { guideSidebar } from "../guide-sidebar";
import { pageId, routeOf, titleOf } from "../src/lib/pages";
import {
  anchorOf,
  componentOf,
  marker,
  remarkNixe,
  siteLink,
  splitComponents,
  type MarkdownNode,
} from "../src/lib/remark";
import { starlightSidebar, type StarlightItem } from "../src/lib/sidebar";

describe("the pages", () => {
  it.each([
    ["index.md", "index", "/"],
    ["download.md", "download", "/download"],
    ["guide/index.md", "guide/index", "/guide/"],
    ["guide/editor.md", "guide/editor", "/guide/editor"],
    ["guide/skills/index.md", "guide/skills/index", "/guide/skills/"],
  ])("%s has its id and keeps its address", (file, id, route) => {
    expect(pageId(file)).toBe(id);
    expect(routeOf(file)).toBe(route);
  });

  it("takes the title from the first heading", () => {
    expect(titleOf("text\n\n# The `agents` page\n## Below\n")).toBe("The agents page");
    expect(titleOf("no heading")).toBeUndefined();
  });
});

describe("the links", () => {
  it.each([
    ["./git-sync#sync", "/guide/editor", "/nixe/guide/git-sync#sync"],
    ["./git-sync", "/guide/", "/nixe/guide/git-sync"],
    ["./skills/", "/guide/", "/nixe/guide/skills/"],
    ["../download", "/guide/editor", "/nixe/download"],
    ["./vault", "/guide/skills/", "/nixe/guide/skills/vault"],
    ["/guide/", "/", "/nixe/guide/"],
    ["/nixe/download", "/", "/nixe/download"],
    ["#sync", "/guide/editor", "#sync"],
    ["https://nodejs.org", "/guide/editor", "https://nodejs.org"],
    ["mailto:a@b.c", "/guide/editor", "mailto:a@b.c"],
  ])("%s on %s gives %s", (href, route, expected) => {
    expect(siteLink(href, route, "/nixe/")).toBe(expected);
  });
});

describe("the anchors", () => {
  it.each([
    ["Appearance & behavior", "appearance-behavior"],
    ["Today's note", "today-s-note"],
    ["/vault-inbox", "vault-inbox"],
    ["1. Sign in", "_1-sign-in"],
  ])("%s stays #%s, as before", (heading, anchor) => {
    expect(anchorOf(heading)).toBe(anchor);
  });
});

describe("the components of a page", () => {
  it("reads the tag of a component and nothing else", () => {
    expect(componentOf('<Screenshot src="a-dark.png" alt="A > B" />')).toEqual({
      name: "Screenshot",
      props: { src: "a-dark.png", alt: "A > B" },
    });
    expect(componentOf("<Downloads />")).toEqual({ name: "Downloads", props: {} });
    expect(componentOf("<br />")).toBeNull();
  });

  it("cuts the HTML of a page at its markers", () => {
    const use = { name: "Screenshot" as const, props: { alt: 'ü "x"' } };
    expect(splitComponents(`<p>a</p>${marker(use)}<p>b</p>`)).toEqual(["<p>a</p>", use, "<p>b</p>"]);
    expect(splitComponents("<p>a</p>")).toEqual(["<p>a</p>"]);
  });

  it("drops the title, sets the anchors and prepares a page for the link check", () => {
    const heading = (depth: number, value: string): MarkdownNode => ({
      type: "heading",
      depth,
      children: [{ type: "text", value }],
    });
    const tree: MarkdownNode = {
      type: "root",
      children: [
        heading(1, "Home"),
        heading(2, "Sync & Tools"),
        heading(2, "Sync & Tools"),
        { type: "link", url: "/download" },
        { type: "html", value: "<Downloads />" },
      ],
    };
    const frontmatter: Record<string, unknown> = {
      hero: { actions: [{ link: "/download" }] },
      features: [{ link: "/guide/tasks" }, {}],
    };
    const root = resolve("site-root");
    remarkNixe({ root, base: "/nixe/" })(tree, {
      path: join(root, "index.md"),
      data: { astro: { frontmatter } },
    });
    expect(tree.children!.map((n) => n.data?.hProperties?.["id"])).toEqual([
      "sync-tools",
      "sync-tools-1",
      undefined,
      undefined,
    ]);
    expect(tree.children![2]!.url).toBe("/nixe/download");
    expect(tree.children![3]!.value).toBe(marker({ name: "Downloads", props: {} }));
    expect(frontmatter["slug"]).toBe("/");
    expect(frontmatter["hero"]).toEqual({
      actions: [{ link: "/nixe/download" }, { link: "/nixe/guide/tasks" }],
    });
  });
});

describe("the sidebar of the site", () => {
  const links = (items: StarlightItem[]): string[] =>
    items.flatMap((i) => ("link" in i ? [i.link] : links(i.items)));

  it("starts a page with pages below it with an overview", () => {
    expect(
      starlightSidebar([{ text: "S", link: "/s/", items: [{ text: "A", link: "/s/a" }] }]),
    ).toEqual([
      {
        label: "S",
        items: [
          { label: "Overview", link: "/s/" },
          { label: "A", link: "/s/a" },
        ],
      },
    ]);
  });

  it("leads only to pages that exist", () => {
    for (const link of links(starlightSidebar(guideSidebar))) {
      const file = link.replace(/\/$/, "/index").slice(1);
      const group = /^guide\/skills\/(vault|school|teach)$/.test(file);
      expect(group || existsSync(join(import.meta.dirname, "..", `${file}.md`)), link).toBe(true);
    }
  });
});
