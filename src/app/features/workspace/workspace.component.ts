import { NgComponentOutlet } from "@angular/common";
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import type { HxTabBarItem, HxTabBarMenuItem, HxTabBarReceive } from "@gravionlabs/helix-ui";
import { HxButton, HxSplitter, HxTabBar, HxTooltip } from "@gravionlabs/helix-ui";

import { ShortcutService } from "../../core/commands/shortcut.service";
import { basename, dirname } from "../../core/markdown/paths";
import { SkillsService } from "../../core/skills/skills.service";
import { startName } from "../../core/mind-map/mind-map-start";
import { SettingsService } from "../../core/settings/settings.service";
import type { TabView } from "../../core/tabs/layout";
import { MAX_RATIO, MIN_RATIO } from "../../core/tabs/layout";
import type { CloseScope, Pane, Tab } from "../../core/tabs/tabs.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { INSERT_NOTE_REFERENCE } from "../../core/commands/terminal.commands";
import { carryNoteTrail } from "./note-trail";
import { PaneComponent } from "./pane.component";
import { commandErrorMessage } from "../../core/i18n/command-error";

const KEY_STEP = 0.02;
/** The menu entries that close several tabs; `command` is the palette command of each. */
const closeEntries = (): readonly {
  scope: CloseScope;
  action: string;
  label: string;
  command: string;
}[] => [
  {
    scope: "others",
    action: "close-others",
    label: $localize`:@@workspaces.tab.closeOthers:Close others`,
    command: "close-other-tabs",
  },
  {
    scope: "right",
    action: "close-right",
    label: $localize`:@@workspaces.tab.closeRight:Close to the right`,
    command: "close-tabs-right",
  },
  {
    scope: "all",
    action: "close-all",
    label: $localize`:@@workspaces.tab.closeAll:Close all`,
    command: "close-all-tabs",
  },
];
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

/**
 * The tab bars and panes: one pane, or two side by side with a draggable divider. With `single` (the
 * phone, #1409) only the active tab of the focused pane, without a tab bar; the tabs keep their state.
 */
@Component({
  selector: "app-workspace",
  imports: [NgComponentOutlet, HxButton, HxSplitter, HxTabBar, HxTooltip],
  templateUrl: "./workspace.component.html",
  styleUrl: "./workspace.component.css",
})
export class WorkspaceComponent {
  protected readonly tabs = inject(TabsService);
  readonly single = input(false);
  /** The panes on screen. */
  protected readonly panes = computed(() =>
    this.single() ? [this.tabs.focusedPane()] : this.tabs.panes(),
  );
  protected readonly split = computed(() => !this.single() && this.tabs.split());
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly shortcuts = inject(ShortcutService);
  private readonly settings = inject(SettingsService);
  private readonly skills = inject(SkillsService);
  private readonly terminal = inject(TerminalService);
  /** The tab menu; "Close" shows the shortcut of the close-tab command. */
  protected readonly menu = computed<readonly HxTabBarMenuItem[]>(() => [
    ...(this.settings.previewTabs()
      ? [
          {
            action: "keep",
            label: $localize`:@@workspaces.tab.keepOpen:Keep open`,
            shortcut: this.shortcuts.display("keep-tab-open"),
            appliesTo: (id: string) => this.isPreview(Number(id)),
          },
        ]
      : []),
    {
      action: "close",
      label: $localize`:@@workspaces.tab.close:Close`,
      shortcut: this.shortcuts.display("close-tab"),
    },
    ...closeEntries().map(({ scope, action, label, command }) => ({
      action,
      label,
      shortcut: this.shortcuts.display(command),
      appliesTo: (id: string) => this.canClose(scope, Number(id)),
    })),
    // A tab of a vault file writes its reference into the terminal (#1362).
    {
      action: "reference",
      label: $localize`:@@workspaces.tab.referenceInTerminal:Reference in terminal`,
      shortcut: this.shortcuts.display(INSERT_NOTE_REFERENCE),
      appliesTo: (id: string) => this.terminal.canReference(this.notePath(Number(id))),
    },
  ]);
  protected readonly paneType = PaneComponent;
  protected readonly minRatio = MIN_RATIO;
  protected readonly maxRatio = MAX_RATIO;
  protected readonly keyStep = KEY_STEP;
  /** The width of both panes in px: the splitter works in px, the stored divider is a ratio. */
  protected readonly width = signal(0);

  constructor() {
    const destroy = inject(DestroyRef);
    carryNoteTrail(this.tabs, this.single);
    afterNextRender(() => {
      const measure = () => this.width.set(this.host.nativeElement.getBoundingClientRect().width);
      measure();
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(measure);
      observer.observe(this.host.nativeElement);
      destroy.onDestroy(() => observer.disconnect());
    });
  }

  protected percent(): number {
    return Math.round(this.tabs.ratio() * 100);
  }

  protected shown(pane: Pane): Tab {
    return pane.tabs.find((t) => t.id === pane.activeId) ?? pane.tabs[0];
  }

  protected title(tab: Tab): string {
    const view = tab.view();
    if (view === "compare")
      return $localize`:Title of a compare tab@@workspaces.tab.compare:Compare ${basename(tab.compare()?.path ?? "").replace(/\.(md|markdown|mdown|mkd)$/i, "")}:name:`.trim();
    if (view === "epub") return tab.epub()?.title ?? $localize`:@@workspaces.tab.book:Book`;
    if (view === "pdf") return tab.pdf()?.title ?? $localize`:@@workspaces.tab.pdf:PDF`;
    if (view === "base") return basename(tab.base() ?? "").replace(/\.base$/i, "");
    if (view === "image") return basename(tab.image() ?? "");
    if (view === "skill")
      return `/${this.skills.skills().find((s) => s.file === tab.skill())?.name ?? basename(dirname(tab.skill() ?? ""))}`;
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

  protected items(pane: Pane): HxTabBarItem[] {
    const previews = this.settings.previewTabs();
    const previewSuffix = $localize`:@@workspaces.tab.previewSuffix: (preview)`;
    return pane.tabs.map((tab) => {
      const preview = previews && this.tabs.isPreview(tab);
      return {
        id: String(tab.id),
        label: this.title(tab),
        preview,
        // The italic title has no text of its own: the tooltip and its description say "preview".
        title: `${tab.doc.path() ?? tab.base() ?? tab.image() ?? tab.skill() ?? tab.pdf()?.path ?? this.title(tab)}${preview ? previewSuffix : ""}`,
        modified: tab.editor.unsaved(),
        missing: tab.doc.missing(),
      };
    });
  }

  private isPreview(tabId: number): boolean {
    return this.tabs
      .panes()
      .some((p) => p.tabs.some((t) => t.id === tabId && this.tabs.isPreview(t)));
  }

  private canClose(scope: CloseScope, tabId: number): boolean {
    const pane = this.tabs.panes().find((p) => p.tabs.some((t) => t.id === tabId));
    return pane !== undefined && this.tabs.canClose(scope, pane.id, tabId);
  }

  protected keep(pane: Pane, id: string): void {
    this.tabs.keepOpen(Number(id), pane.id);
  }

  protected activate(pane: Pane, id: string | null): void {
    if (id !== null) this.tabs.activate(pane.id, Number(id));
  }

  protected closeTab(pane: Pane, id: string): void {
    this.tabs.closeTab(pane.id, Number(id));
  }

  protected onMenu(pane: Pane, event: { id: string; action: string }): void {
    if (event.action === "close") this.closeTab(pane, event.id);
    else if (event.action === "keep") this.keep(pane, event.id);
    else if (event.action === "close-others") this.tabs.closeOthers(pane.id, Number(event.id));
    else if (event.action === "close-right") this.tabs.closeToTheRight(pane.id, Number(event.id));
    else if (event.action === "close-all") this.tabs.closeAll(pane.id);
    else if (event.action === "reference")
      void this.terminal.insertReference(this.notePath(Number(event.id)));
  }

  /** The note file of the tab `tabId` of any pane; null for a tab of another view. */
  private notePath(tabId: number): string | null {
    const tab = this.tabs
      .panes()
      .flatMap((p) => p.tabs)
      .find((t) => t.id === tabId);
    return tab && tab.view() === null ? tab.doc.path() : null;
  }

  protected receive(pane: Pane, event: HxTabBarReceive): void {
    const from = Number(event.from.replace("pane-", ""));
    this.tabs.moveTabToPane(from, Number(event.id), pane.id, event.index);
  }

  protected addTab(pane: Pane): void {
    this.tabs.focusPane(pane.id);
    try {
      this.tabs.newTab();
    } catch (err) {
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  protected resize(size: number): void {
    if (this.width() > 0) this.tabs.setRatio(size / this.width());
  }
}
