import { basename, dirname } from "../../core/markdown/paths";
import { startName } from "../../core/mind-map/mind-map-start";
import type { TabView } from "../../core/tabs/layout";
import type { Tab } from "../../core/tabs/tab";

type UntitledView =
  | "compare"
  | "review"
  | "image"
  | "log"
  | "epub"
  | "pdf"
  | "base"
  | "config"
  | "skill"
  | "profile"
  | "mind-map";
const viewTitles = (): Record<Exclude<TabView, UntitledView>, string> => ({
  settings: $localize`:Title of the settings tab@@workspaces.tab.settings:Settings`,
  health: $localize`:Title of the vault health tab@@workspaces.tab.health:Vault health`,
  links: $localize`:Title of the links tab@@workspaces.tab.links:Links`,
  graph: $localize`:Title of the graph tab@@workspaces.tab.graph:Graph`,
});

/** A skill by its `SKILL.md` (vault-relative) and its name. */
export interface NamedSkill {
  readonly file: string;
  readonly name: string;
}

/** The title of a tab, in the tab bar of the desktop and the tab overview of the phone (#1667). */
export function tabTitle(tab: Tab, skills: readonly NamedSkill[]): string {
  const view = tab.view();
  if (view === "compare")
    return $localize`:Title of a compare tab@@workspaces.tab.compare:Compare ${basename(tab.compare()?.path ?? "").replace(/\.(md|markdown|mdown|mkd)$/i, "")}:name:`.trim();
  if (view === "epub") return tab.epub()?.title ?? $localize`:@@workspaces.tab.book:Book`;
  if (view === "pdf") return tab.pdf()?.title ?? $localize`:@@workspaces.tab.pdf:PDF`;
  if (view === "base") return basename(tab.base() ?? "").replace(/\.base$/i, "");
  if (view === "image") return basename(tab.image() ?? "");
  if (view === "skill")
    return `/${skills.find((s) => s.file === tab.skill())?.name ?? basename(dirname(tab.skill() ?? ""))}`;
  if (view === "mind-map") {
    const start = tab.mindMap();
    return $localize`:Title of a mind map tab, with the name of the note or the search@@workspaces.tab.mindMap:Mind map of ${start ? startName(start) : ""}:name:`.trim();
  }
  if (view === "review") return $localize`:@@workspaces.tab.review:Review a suggestion`;
  if (view === "config")
    return $localize`:Title of the vault configuration tab@@workspaces.tab.config:Vault configuration`;
  if (view === "profile")
    return $localize`:Title of the tab with the manifest of a vault profile@@workspaces.tab.profile:Profile ${tab.profile() ?? ""}:name:`;
  if (view === "log") return $localize`:Title of the log tab@@workspaces.tab.log:Log`;
  if (view) return viewTitles()[view];
  const path = tab.doc.path();
  return path
    ? basename(path).replace(/\.(md|markdown|mdown|mkd)$/i, "")
    : $localize`:@@workspaces.tab.new:New tab`;
}

const kinds = (): Record<TabView | "note" | "empty", string> => ({
  note: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.note:Note`,
  empty: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.empty:Empty`,
  settings: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.settings:Settings`,
  health: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.health:Vault health`,
  links: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.links:Links`,
  graph: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.graph:Graph`,
  image: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.image:Image`,
  compare: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.compare:Compare`,
  review: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.review:Review`,
  log: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.log:Log`,
  epub: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.epub:Book`,
  pdf: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.pdf:PDF`,
  base: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.base:Base`,
  config: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.config:Vault configuration`,
  profile: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.profile:Profile`,
  skill: $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.skill:Skill`,
  "mind-map": $localize`:Type of a tab in the tab overview of the phone@@tabOverview.kind.mindMap:Mind map`,
});

/** What a tab shows, in words: a note, an empty tab or the name of its view (#1667). */
export function tabKind(tab: Tab): string {
  return kinds()[tab.view() ?? (tab.doc.path() === null ? "empty" : "note")];
}
