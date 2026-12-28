import type { BaseView } from "../../core/file/backend";
import type { BaseChoice } from "../../core/tabs/tabs.service";

/**
 * The index of the chosen view, which an edit of the file may have moved; else the first table view,
 * as the core picks it. Null without a view.
 */
export function shownView(views: BaseView[], chosen: BaseChoice["view"]): number | null {
  if (chosen) {
    if (views[chosen.index]?.name === chosen.name) return chosen.index;
    const named = views.findIndex((v) => v.name === chosen.name);
    if (chosen.name !== null && named >= 0) return named;
  }
  if (!views.length) return null;
  return Math.max(
    views.findIndex((v) => v.type === "table"),
    0,
  );
}

/** The index of the view called `name`, else of one that differs in case only; null without one. */
export function namedView(views: BaseView[], name: string): number | null {
  let index = views.findIndex((v) => v.name === name);
  if (index < 0) index = views.findIndex((v) => v.name?.toLowerCase() === name.toLowerCase());
  return index < 0 ? null : index;
}
