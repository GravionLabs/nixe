// The pages stay where they are (`site/`, outside `src/content/docs`): a content collection with a
// `glob` loader reads them in place. The pages of the skill catalog have no file: a loader makes them
// from the skills of the repository.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { docsSchema } from "@astrojs/starlight/schema";
import { helixSchema } from "@gravionlabs/helix-starlight/schema";
import { glob, type Loader } from "astro/loaders";
import { defineCollection } from "astro:content";
import { GROUPS, page, type Group } from "../skill-catalog.ts";
import { PAGE_PATTERN, pageId, titleOf } from "./lib/pages.ts";

const pages = glob({
  base: ".",
  pattern: PAGE_PATTERN,
  generateId: ({ entry }) => pageId(entry),
});

/**
 * The glob loader, with the title taken from the first heading of a page: most pages have no front
 * matter, so that they read well on GitHub too.
 */
const docs: Loader = {
  name: "nixe-docs",
  load: (context) =>
    pages.load({
      ...context,
      parseData: (props) =>
        context.parseData({
          ...props,
          data: {
            ...props.data,
            title: props.data["title"] ?? titleOf(readFileSync(props.filePath!, "utf8")),
          },
        }),
    }),
};

/**
 * One entry per group of skills, rendered like a page of the site. Each gets the address of the file
 * it would be, so that the remark plugins and the link check treat it as one.
 */
const skills: Loader = {
  name: "nixe-skills",
  async load({ store, renderMarkdown }) {
    store.clear();
    for (const group of Object.keys(GROUPS) as Group[]) {
      const rendered = await renderMarkdown(page(group), {
        fileURL: pathToFileURL(resolve("guide/skills", `${group}.md`)),
      });
      store.set({ id: group, data: { title: GROUPS[group].title }, rendered });
    }
  },
};

export const collections = {
  docs: defineCollection({ loader: docs, schema: docsSchema({ extend: helixSchema }) }),
  skills: defineCollection({ loader: skills }),
};
