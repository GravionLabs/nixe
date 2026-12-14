import type { SidebarItem } from "../../guide-sidebar.ts";

export type StarlightItem =
  | { label: string; link: string }
  | { label: string; items: StarlightItem[] };

/**
 * The sidebar of the guide as Starlight items. A group of Starlight is no link, so a page with pages
 * below it becomes a group that starts with its own page as "Overview".
 */
export function starlightSidebar(items: SidebarItem[]): StarlightItem[] {
  return items.map(({ text, link, items: below }) => {
    if (!below) return { label: text, link: link! };
    const own = link ? [{ label: "Overview", link }] : [];
    return { label: text, items: [...own, ...starlightSidebar(below)] };
  });
}
