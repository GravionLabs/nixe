// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandRegistry } from "../commands/command-registry";
import { GitService } from "../git/git.service";
import { PluginViewRegistry } from "../plugins/plugin-views";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { MobileDrawerService } from "./mobile-drawer.service";
import { MobileShellService } from "./mobile-shell.service";
import { ShellService } from "./shell.service";

const platform = vi.hoisted(() => ({ kind: "desktop" }));
vi.mock("@gravionlabs/helix-app", () => ({
  getHxPlatform: () => platform.kind,
  getHxPlatformKind: (p: string) => p,
}));

describe("ShellService", () => {
  const activeView = signal("files");
  const sidebarVisible = signal(true);
  const vaultRoot = signal<string | null>("/v");
  const root = signal<string | null>("/v");
  const available = signal(true);
  const epubTocVisible = signal(true);
  const view = signal<string | null>(null);
  let shell: ShellService;
  let commands: CommandRegistry;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    activeView.set("files");
    sidebarVisible.set(true);
    vaultRoot.set("/v");
    root.set("/v");
    available.set(true);
    epubTocVisible.set(true);
    view.set(null);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SettingsService,
          useValue: { activeView, sidebarVisible, epubTocVisible },
        },
        { provide: TabsService, useValue: { activeTab: () => ({ view }) } },
        { provide: WorkspaceService, useValue: { vaultRoot, root } },
        { provide: GitService, useValue: { available } },
      ],
    });
    commands = TestBed.inject(CommandRegistry);
    shell = TestBed.inject(ShellService);
  });

  describe("on the phone, which has no sidebar (#1624)", () => {
    it.each([
      ["note-history", "history"],
      ["git-changes", "git"],
    ])("opens the drawer with the view of %s", (command, section) => {
      TestBed.inject(MobileShellService).active.set(true);
      const drawer = TestBed.inject(MobileDrawerService);
      expect(commands.execute(command)).toBe(true);
      expect(drawer.visible()).toBe(true);
      expect(drawer.section()).toBe(section);
    });

    it.each(["tasks", "tags", "bases"])("opens the drawer when %s is shown", (id) => {
      TestBed.inject(MobileShellService).active.set(true);
      const drawer = TestBed.inject(MobileDrawerService);
      shell.show(id);
      expect(drawer.visible()).toBe(true);
      expect(drawer.section()).toBe(id);
    });

    it("keeps the drawer closed for a view it has no section for", () => {
      TestBed.inject(MobileShellService).active.set(true);
      shell.show("scripts");
      expect(TestBed.inject(MobileDrawerService).visible()).toBe(false);
    });

    it("keeps the drawer closed on the desktop", () => {
      shell.show("tasks");
      expect(TestBed.inject(MobileDrawerService).visible()).toBe(false);
    });
  });

  describe("agent scripts", () => {
    it("shows the Scripts view with its command on the desktop", () => {
      expect(shell.items().map((i) => i.id)).toContain("scripts");
      expect(commands.execute("show-scripts")).toBe(true);
      expect(shell.shownView()).toBe("scripts");
    });

    it("has neither the view nor the command on iOS", () => {
      platform.kind = "mobile";
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: SettingsService, useValue: { activeView, sidebarVisible, epubTocVisible } },
          { provide: TabsService, useValue: { activeTab: () => ({ view }) } },
          { provide: WorkspaceService, useValue: { vaultRoot, root } },
          { provide: GitService, useValue: { available } },
        ],
      });
      const ios = TestBed.inject(ShellService);
      expect(ios.items().map((i) => i.id)).not.toContain("scripts");
      expect(TestBed.inject(CommandRegistry).get("show-scripts")).toBeUndefined();
      ios.show("scripts");
      expect(ios.activeView()).toBe("files");
      platform.kind = "desktop";
    });
  });

  describe("vault skills", () => {
    it("shows the Skills view with its command on the desktop", () => {
      expect(shell.items().map((i) => i.id)).toContain("skills");
      expect(commands.execute("show-skills")).toBe(true);
      expect(shell.shownView()).toBe("skills");
    });

    it("has neither the view nor the command on iOS", () => {
      platform.kind = "mobile";
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: SettingsService, useValue: { activeView, sidebarVisible, epubTocVisible } },
          { provide: TabsService, useValue: { activeTab: () => ({ view }) } },
          { provide: WorkspaceService, useValue: { vaultRoot, root } },
          { provide: GitService, useValue: { available } },
        ],
      });
      const ios = TestBed.inject(ShellService);
      expect(ios.items().map((i) => i.id)).not.toContain("skills");
      expect(TestBed.inject(CommandRegistry).get("show-skills")).toBeUndefined();
      platform.kind = "desktop";
    });
  });

  describe("the view switch", () => {
    it("switches to another view and keeps the sidebar open", () => {
      shell.select("search");
      expect(shell.activeView()).toBe("search");
      expect(shell.shownView()).toBe("search");
    });

    it("collapses the sidebar when the active view is chosen, and opens it again", () => {
      shell.select("files");
      expect(shell.shownView()).toBeNull();
      expect(activeView()).toBe("files");
      shell.select("files");
      expect(shell.shownView()).toBe("files");
    });

    it("opens a collapsed sidebar with another view", () => {
      sidebarVisible.set(false);
      shell.select("git");
      expect(shell.shownView()).toBe("git");
    });

    it("runs the command of a tab view or an action and leaves the active view alone", () => {
      const run = vi.fn();
      commands.register({ id: "vault-health", group: "Other", title: "Health", run });
      commands.register({ id: "open-settings", group: "Other", title: "Settings", run });
      shell.select("health");
      shell.select("settings");
      expect(run).toHaveBeenCalledTimes(2);
      expect(shell.activeView()).toBe("files");
      expect(shell.shownView()).toBe("files");
    });

    it("falls back to the files when the Git view is gone, and shows nothing without a folder", () => {
      activeView.set("git");
      available.set(false);
      expect(shell.activeView()).toBe("files");
      root.set(null);
      expect(shell.shownView()).toBeNull();
    });

    it("lists the items of the vault, with the Git view only for a repository", () => {
      expect(shell.items().map((i) => i.id)).toEqual([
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
        "daily-note",
        "health",
        "settings",
      ]);
      available.set(false);
      expect(shell.items().map((i) => i.id)).not.toContain("history");
      expect(shell.items().map((i) => i.id)).not.toContain("git");
      vaultRoot.set(null);
      expect(shell.items().map((i) => i.id)).toEqual(["files", "settings"]);
    });
  });

  describe("the views of plugins", () => {
    const id = "plugin-view:cal";
    const containerEl = document.createElement("div");
    let unregister: () => void;

    beforeEach(async () => {
      const views = TestBed.inject(PluginViewRegistry);
      unregister = views.register(
        "cal",
        () => ({
          containerEl,
          getViewType: () => "cal",
          getDisplayText: () => "Calendar",
          onOpen: () => {},
          onClose: () => {},
        }),
        () => {},
      );
      await views.createLeaf().setViewState({ type: "cal" });
    });

    it("are items of the activity bar that fill the sidebar", () => {
      expect(shell.items().find((i) => i.id === id)).toMatchObject({
        label: "Calendar",
        position: "top",
        kind: "view",
      });
      expect(shell.shownPluginView()).toBeNull();
      shell.select(id);
      expect(shell.shownView()).toBe(id);
      expect(shell.shownPluginView()?.containerEl).toBe(containerEl);
      shell.select(id);
      expect(shell.shownPluginView()).toBeNull();
      shell.show(id);
      expect(shell.shownPluginView()).not.toBeNull();
    });

    it("leave the files behind and lose their item when they close", () => {
      shell.show(id);
      unregister();
      expect(shell.shownView()).toBe("files");
      expect(shell.shownPluginView()).toBeNull();
      expect(shell.items().map((i) => i.id)).not.toContain(id);
      activeView.set("search");
      shell.show(id);
      expect(shell.activeView()).toBe("search");
    });
  });

  describe("the activity bar groups", () => {
    it("puts the views at the top and the actions at the bottom, without the palette", () => {
      const items = shell.items();
      expect(items.filter((i) => i.position === "top").every((i) => i.kind === "view")).toBe(true);
      expect(items.filter((i) => i.position === "bottom").every((i) => i.kind === "action")).toBe(
        true,
      );
      expect(items.map((i) => i.id)).not.toContain("command-palette");
    });

    it("names the shortcut in the tooltip of an item", () => {
      const label = (id: string) => shell.items().find((i) => i.id === id)?.label;
      expect(label("search")).toMatch(/^Search \(.*F\)$/);
      expect(label("daily-note")).toBe("Daily note");
      commands.register({
        id: "daily-note",
        group: "Other",
        title: "Daily note",
        shortcut: "Mod+Shift+D",
        run: () => undefined,
      });
      expect(label("daily-note")).toMatch(/^Daily note \(.*D\)$/);
    });
  });

  describe("the commands", () => {
    it("toggle the sidebar", () => {
      commands.execute("toggle-sidebar");
      expect(shell.shownView()).toBeNull();
      commands.execute("toggle-sidebar");
      expect(shell.shownView()).toBe("files");
    });

    it("hide and show the table of contents of a book, only in a book tab", () => {
      expect(commands.execute("toggle-epub-toc")).toBe(false);
      expect(epubTocVisible()).toBe(true);
      view.set("epub");
      expect(commands.execute("toggle-epub-toc")).toBe(true);
      expect(epubTocVisible()).toBe(false);
      commands.execute("toggle-epub-toc");
      expect(epubTocVisible()).toBe(true);
    });

    it("select the search view, also from a collapsed sidebar, instead of toggling a panel", () => {
      sidebarVisible.set(false);
      expect(commands.execute("search")).toBe(true);
      expect(shell.shownView()).toBe("search");
      commands.execute("search");
      expect(shell.shownView()).toBe("search");
    });

    it("select the Git view only in a repository", () => {
      available.set(false);
      expect(commands.execute("git-changes")).toBe(false);
      available.set(true);
      commands.execute("git-changes");
      expect(shell.shownView()).toBe("git");
    });

    it("select the files", () => {
      activeView.set("search");
      commands.execute("show-files");
      expect(shell.shownView()).toBe("files");
    });

    it("keep the shortcut of the search", () => {
      expect(
        commands.findByKey({
          key: "f",
          metaKey: true,
          ctrlKey: false,
          shiftKey: true,
          altKey: false,
        })?.id,
      ).toBe("search");
    });
  });
});
