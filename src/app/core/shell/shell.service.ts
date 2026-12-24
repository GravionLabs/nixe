import { Injectable, computed, inject } from "@angular/core";
import type { HxActivityBarItem } from "@gravionlabs/helix-app/workbench";

import { CommandRegistry, formatShortcut } from "../commands/command-registry";
import { GitService } from "../git/git.service";
import { PluginViewRegistry } from "../plugins/plugin-views";
import { scriptsSupported } from "../scripts/scripts-platform";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { isDrawerSection, MobileDrawerService } from "./mobile-drawer.service";
import { MobileShellService } from "./mobile-shell.service";
import type { NixeView, ViewContext } from "./views";
import { availableViews, findView, isSidebarView, resolveView } from "./views";

/** The activity bar and the sidebar: one active view, shown or collapsed. */
@Injectable({ providedIn: "root" })
export class ShellService {
  private readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly git = inject(GitService);
  private readonly tabs = inject(TabsService);
  private readonly commands = inject(CommandRegistry);
  private readonly pluginViews = inject(PluginViewRegistry);
  private readonly mobileShell = inject(MobileShellService);
  private readonly drawer = inject(MobileDrawerService);

  /** Views of the desktop only are left out on iOS. */
  private readonly desktop = scriptsSupported();

  constructor() {
    const inVault = () => this.workspace.vaultRoot() !== null;
    this.commands.register({
      id: "toggle-sidebar",
      group: "View",
      title: $localize`:@@command.toggleSidebar:Toggle sidebar`,
      shortcut: "Mod+B",
      run: () => this.toggleSidebar(),
    });
    this.commands.register({
      id: "toggle-epub-toc",
      group: "View",
      title: $localize`:@@command.toggleTableOfContentsOfTheBook:Toggle table of contents of the book`,
      when: () => this.tabs.activeTab().view() === "epub",
      run: () => this.settings.epubTocVisible.update((visible) => !visible),
    });
    this.commands.register({
      id: "show-files",
      group: "View",
      title: $localize`:@@command.showFiles:Show files`,
      run: () => this.show("files"),
    });
    this.commands.register({
      id: "search",
      group: "Navigate",
      title: $localize`:@@command.searchVault:Search vault`,
      shortcut: "Mod+Shift+F",
      keys: ["Mod+Shift+F"],
      when: inVault,
      run: () => this.show("search"),
    });
    if (this.desktop) {
      this.commands.register({
        id: "show-scripts",
        group: "Scripts",
        title: $localize`:@@command.showScripts:Show scripts`,
        when: inVault,
        run: () => this.show("scripts"),
      });
      this.commands.register({
        id: "show-skills",
        group: "Vault",
        title: $localize`:@@command.showSkills:Show skills`,
        when: inVault,
        run: () => this.show("skills"),
      });
    }
    this.commands.register({
      id: "note-history",
      icon: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l4 2",
      group: "Git",
      title: $localize`:@@command.noteHistory:Note history`,
      when: () => this.git.available(),
      run: () => this.show("history"),
    });
    this.commands.register({
      id: "git-changes",
      group: "Git",
      title: $localize`:@@command.gitChanges:Git changes`,
      when: () => this.git.available(),
      run: () => this.show("git"),
    });
  }

  private readonly context = computed<ViewContext>(() => ({
    vault: this.workspace.vaultRoot() !== null,
    git: this.git.available(),
    desktop: this.desktop,
  }));

  /** The view of the sidebar: the stored one, or the files when it is not available. */
  readonly activeView = computed(() => {
    const id = this.settings.activeView();
    return this.pluginViews.panel(id) ? id : resolveView(id, this.context());
  });
  readonly collapsed = computed(() => !this.settings.sidebarVisible());
  /** The view the sidebar shows now; null while it is collapsed or no folder is open. */
  readonly shownView = computed(() =>
    this.collapsed() || this.workspace.root() === null ? null : this.activeView(),
  );

  /** The view of a plugin the sidebar shows now; null while it shows another one or none. */
  readonly shownPluginView = computed(() => {
    const id = this.shownView();
    return id === null ? null : (this.pluginViews.panel(id) ?? null);
  });

  /** The items of the activity bar; the open views of plugins follow the ones of Nixe. */
  readonly items = computed<HxActivityBarItem[]>(() => [
    ...availableViews(this.context()).map((view) => ({
      id: view.id,
      label: this.tooltip(view),
      icon: view.icon,
      position: view.position,
      kind: view.kind,
    })),
    ...this.pluginViews.panels().map(({ id, label }) => ({
      id,
      label,
      icon: "plugin",
      position: "top" as const,
      kind: "view" as const,
    })),
  ]);

  /** The name of an item with its shortcut, e.g. `Search (Ctrl+Shift+F)`; the bar shows it as tooltip. */
  private tooltip(view: NixeView): string {
    const id = view.shortcutCommand ?? view.command;
    const command = this.commands.all().find((c) => c.id === id); // all() is reactive: the tooltip follows later registrations
    const shortcut = command ? this.commands.shortcutOf(command) : "";
    return shortcut
      ? `${view.label} (${formatShortcut(shortcut, navigator.userAgent.includes("Mac"))})`
      : view.label;
  }

  /** A click on the activity bar: the active view collapses the sidebar, another view switches to it. */
  select(id: string): void {
    if (!this.fillsSidebar(id)) {
      const command = findView(id)?.command;
      if (command) this.commands.execute(command);
      return;
    }
    if (id === this.activeView() && !this.collapsed()) this.settings.sidebarVisible.set(false);
    else this.show(id);
  }

  /**
   * Makes a view of the sidebar the active one and opens the sidebar. The phone has no sidebar: there the
   * drawer opens with the view, when it has a section for it (#1624).
   */
  show(id: string): void {
    if (!this.fillsSidebar(id)) return;
    this.settings.activeView.set(id);
    this.settings.sidebarVisible.set(true);
    if (this.mobileShell.active() && isDrawerSection(id)) {
      this.drawer.section.set(id);
      this.drawer.open();
    }
  }

  private fillsSidebar(id: string): boolean {
    return isSidebarView(id) || this.pluginViews.panel(id) !== undefined;
  }

  toggleSidebar(): void {
    this.settings.sidebarVisible.update((v) => !v);
  }
}
