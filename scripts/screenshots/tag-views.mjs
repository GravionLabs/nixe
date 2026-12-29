// The views of tasks and tags among the screenshots (#402, #2105): `views.mjs` lists them with its own.
import { openFolder, openNote, openView, ready } from "./views.mjs";

export const TAG_VIEWS = [
  {
    name: "tasks",
    run: async (page) => {
      await ready(page);
      await openView(page, "tasks");
      await page.getByRole("button", { name: /A graph of the notes/ }).click();
      await page.locator(".cm-content").waitFor();
    },
  },
  {
    name: "tags",
    run: async (page) => {
      await ready(page);
      await openFolder(page, "Projects");
      await openNote(page, "Nixe");
      await page.locator(".cm-content").waitFor();
      await openView(page, "tags");
      const tree = page.getByRole("tree", { name: "Tags" });
      await tree.getByRole("button", { name: "Expand food" }).click();
      await tree.getByRole("button", { name: "Expand reading" }).click();
    },
  },
];
