import { Injectable, inject, signal } from "@angular/core";
import {
  HX_SETTINGS_PAGE_APPEARANCE,
  HxSettingsRegistry,
  getHxPlatform,
  getHxPlatformKind,
} from "@gravionlabs/helix-app";

import { detectAppOs } from "../appearance/app-os";
import { detectPlatform } from "../appearance/appearance-core";
import { AppearanceService } from "../appearance/appearance.service";
import { CommandRegistry } from "../commands/command-registry";
import type { ObsidianSetting } from "../file/backend";
import { backend } from "../file/backend";
import { GitService } from "../git/git.service";
import { FolderRolesService } from "../workspace/folder-roles.service";
import { SkillsService } from "../skills/skills.service";
import { VaultSkillsService } from "../workspace/vault-skills.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { LogActionsService } from "../log/log-actions.service";
import { MobileShellService } from "../shell/mobile-shell.service";
import { PluginFailures } from "../plugins/plugin-failures";
import { PluginState } from "../plugins/plugin-state";
import { PluginUnmapped } from "../plugins/plugin-unmapped";
import { scriptsSupported } from "../scripts/scripts-platform";
import { TerminalService } from "../terminal/terminal.service";
import { relaunch } from "@tauri-apps/plugin-process";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { LicensesService } from "./licenses.service";
import { ReleaseNotesService } from "../updater/release-notes.service";
import { LocationsService } from "./locations.service";
import type { SettingRowTemplates } from "./setting-rows";
import { RETIRED_PAGES, builtinSettings } from "./builtin-sections";
import { helixGroups, localizedAppearancePage } from "./helix-texts";
import { SettingsService } from "./settings.service";

/**
 * The settings of nixe in the helix settings view (#730): registers the groups and pages once with
 * `HxSettingsRegistry` and keeps the page and the collapsed groups of the view (in memory) and the Obsidian
 * settings of the vault.
 */
@Injectable({ providedIn: "root" })
export class SettingsPageService {
  private readonly registry = inject(HxSettingsRegistry);
  private readonly workspace = inject(WorkspaceService);
  private readonly locations: LocationsService;
  private readonly plugins = inject(PluginState);
  private readonly pluginUnmapped = inject(PluginUnmapped);
  private readonly pluginFailures = inject(PluginFailures);
  private readonly terminal = inject(TerminalService);

  /** The id of the page `hx-settings-view` shows; a deep link sets it. */
  readonly page = signal<string>(HX_SETTINGS_PAGE_APPEARANCE);
  /** The ids of the collapsed groups of the view. */
  readonly collapsed = signal<readonly string[]>([]);
  /** The templates of the custom rows, handed over by the host; without them those rows are left out. */
  private readonly rows = signal<SettingRowTemplates | null>(null);
  private readonly obsidian = signal<readonly ObsidianSetting[] | null>(null);

  constructor() {
    const commands = inject(CommandRegistry);
    const updater = inject(HxUpdateService);
    const appearance = inject(AppearanceService);
    const git = inject(GitService);
    const terminal = this.terminal;
    const logActions = inject(LogActionsService);
    const mobileShell = inject(MobileShellService);
    const folderRoles = inject(FolderRolesService);
    const vaultSkills = inject(VaultSkillsService);
    const skills = inject(SkillsService);
    const locations = inject(LocationsService);
    this.locations = locations;
    const licenses = inject(LicensesService);
    const releaseNotes = inject(ReleaseNotesService);
    const settings = inject(SettingsService);
    const addPlugin = {
      available: () => this.plugins.vault() !== null,
      run: () => this.plugins.add(),
    };
    const removePlugin = (id: string) => this.plugins.remove(id);
    // The phones run no plugins, so they neither add nor remove one.
    const onPhone = () => getHxPlatformKind(getHxPlatform()) === "mobile";
    const builtin = builtinSettings(
      {
        appearance: {
          themes: () => appearance.themes(),
          snippets: () => appearance.snippets(),
          folder: () => appearance.folder(),
        },
        git: {
          tokenStored: () => git.tokenStored(),
          tokenPrompt: () => git.tokenPrompt()?.reason ?? null,
          saveToken: (token) => git.saveToken(token),
          deleteToken: () => git.deleteToken(),
          cancelTokenPrompt: () => git.cancelTokenPrompt(),
          gh: {
            available: () => git.ghAvailable(),
            code: () => git.ghCode(),
            busy: () => git.ghSigningIn(),
            error: () => git.ghError(),
            notice: () => git.ghNotice(),
            hosts: () => git.hosts(),
            signIn: (host) => git.signInWithGh(host),
            cancel: () => git.cancelGhSignIn(),
          },
        },
        locations: {
          variables: () => locations.variables(),
          save: (name, path, previous) => locations.save(name, path, previous),
          remove: (name) => locations.remove(name),
        },
        plugins: {
          list: () => this.plugins.plugins(),
          error: () => this.plugins.error(),
          failure: (id) => this.pluginFailures.of(id),
          unmapped: (id) => this.pluginUnmapped.of(id),
          setEnabled: (id, on) => this.plugins.setEnabled(id, on),
          // Read with the page, not once.
          get add() {
            return onPhone() ? undefined : addPlugin;
          },
          get remove() {
            return onPhone() ? undefined : removePlugin;
          },
        },
        terminal: terminal.supported
          ? {
              setEnabled: (v) => terminal.setEnabled(v),
              installed: () => terminal.installedPresets(),
            }
          : undefined,
        scripts: scriptsSupported(),
        settings,
        obsidian: () => this.obsidian(),
        roles: () => folderRoles.roles(),
        inboxConvert: {
          get: () => folderRoles.inboxConvert(),
          set: (on) => folderRoles.setInboxConvert(on),
        },
        skills: terminal.supported
          ? { available: () => vaultSkills.available(), update: () => void vaultSkills.update() }
          : undefined,
        skillAgents: skills.supported ? () => skills.agents() : undefined,
        editConfig: () => void commands.execute("edit-vault-config"),
        commands: () => commands.all(),
        restart: () => void relaunch(),
        version: () => updater.version,
        // The desktop checks from its menu and status bar; on Android this is the button.
        checkUpdates:
          detectPlatform(navigator.userAgent) === "android"
            ? () => void updater.check({ manual: true })
            : undefined,
        licenses: () => licenses.visible.set(true),
        releaseNotes: () => void releaseNotes.show(),
        logFolder: () => logActions.folder(),
        phoneLog: {
          active: () => mobileShell.active(),
          show: () => logActions.show(),
          copy: () => void logActions.copy(),
        },
        // The iPhone and the iPad only, and only where the web view can share (#2014).
        shareLog:
          detectAppOs() === "ios" && typeof navigator.share === "function"
            ? () => void logActions.share()
            : undefined,
      },
      () => this.rows(),
    );
    for (const group of [...helixGroups(), ...builtin.groups]) this.registry.registerGroup(group);
    for (const page of builtin.pages) this.registry.registerPage(page);
    // helix registers its Appearance page at startup, so it is there to be replaced.
    const appearancePage = this.registry
      .groups()
      .flatMap((group) => group.pages)
      .find((page) => page.id === HX_SETTINGS_PAGE_APPEARANCE);
    if (appearancePage) this.registry.registerPage(localizedAppearancePage(appearancePage));
    for (const [old, page] of RETIRED_PAGES) this.registry.retire(old, page);
    settings.appearanceSections.set(builtin.appearanceSections);
  }

  /**
   * The host of the view hands over the templates of the custom rows. Returns a function that takes them back,
   * for when the host goes; a newer host keeps its own.
   */
  useRows(templates: SettingRowTemplates): () => void {
    this.rows.set(templates);
    return () => {
      if (this.rows() === templates) this.rows.set(null);
    };
  }

  /** Reads the Obsidian settings, the locations, the plugins and the installed agent CLIs; the tab itself is opened by `TabsService`. */
  async open(): Promise<void> {
    await Promise.all([
      this.refreshObsidian(),
      this.locations.load(),
      this.plugins.refresh(),
      // The settings mark a main agent whose CLI is not installed (#1361).
      this.terminal.refreshInstalled(),
    ]);
  }

  /** Reads the own location variables of the device (once). */
  loadLocations(): Promise<void> {
    return this.locations.load();
  }

  /** Shows the page `id` (a retired id opens its replacement). */
  select(id: string): void {
    this.page.set(id);
  }

  /** Reads `.nixe/config.json` of the open vault again; no vault open shows nothing. */
  async refreshObsidian(): Promise<void> {
    if (this.workspace.vaultRoot() === null) {
      this.obsidian.set(null);
      return;
    }
    this.obsidian.set(await backend.obsidianSettings().catch(() => null));
  }
}
