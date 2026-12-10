import { Injectable, computed, inject, signal } from "@angular/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-app";

import { CommandRegistry } from "../commands/command-registry";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { TerminalBackend, type SkillStart } from "./terminal-backend";
import { TERMINAL_PRESETS, firstTabPreset, type TerminalPreset } from "./terminal-presets";
import { commandErrorMessage } from "../i18n/command-error";
import { noteReference, vaultRelative } from "./note-reference";

export const TERMINAL_CONFIRM =
  "The terminal runs commands with your rights, like any program you start. A vault from someone else, or a note that tells you to paste a command, can harm your computer. Enable the terminal?";

/** The question of an action that needs the terminal, once the user has confirmed it before. */
export const TERMINAL_OFF_QUESTION = "The terminal is off. Enable the terminal?";

/** The same question with the security warning, while the user has never confirmed. */
export const TERMINAL_OFF_CONFIRM = `The terminal is off. ${TERMINAL_CONFIRM}`;

/** One tab of the panel: its own session; `key` is stable for the life of the tab. */
export interface TerminalTab {
  readonly key: number;
  readonly title: string;
  /** The preset whose CLI runs in the tab instead of the shell. */
  readonly preset: string | null;
  /** The skill call the first session of the tab starts; a restart opens the shell. */
  readonly skill?: SkillStart;
  /** The Lucide icon of the agent of the preset, shown before the title. */
  readonly icon?: string;
}

/** The bottom panel with the shell: the command, the opt-in setting and its confirmation. Desktop only. */
@Injectable({ providedIn: "root" })
export class TerminalService {
  private readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly commands = inject(CommandRegistry);
  private readonly backend = inject(TerminalBackend);

  /** iOS has no process spawning: there the command, the setting and the panel are absent. */
  readonly supported = getHxPlatformKind(getHxPlatform()) !== "mobile";
  /** A message for the toast; the app clears it. */
  readonly notice = signal<string | null>(null);
  /** The panel exists: supported, enabled and a vault is open. Its buttons are shown only then. */
  readonly available = computed(
    () => this.supported && this.settings.terminalEnabled() && this.workspace.vaultRoot() !== null,
  );
  /** The panel is shown: available and wanted. */
  readonly open = computed(() => this.available() && this.settings.terminalVisible());

  /** The tabs of the panel, in order. */
  readonly tabs = signal<readonly TerminalTab[]>([]);
  /** The key of the shown tab, or null while there is none. */
  readonly activeKey = signal<number | null>(null);
  private nextKey = 1;
  /** The first tab of a vault was opened; closing the last tab then leaves the panel empty until it is shown again. */
  private seeded = false;
  /** The check of the installed CLIs for the first tab; resolves to the key of the tab it opened. */
  private seeding: Promise<number | null> | null = null;
  /** Counts `reset()`, so a check that outlives its vault opens nothing. */
  private generation = 0;
  /** The presets of `TERMINAL_PRESETS` whose CLI is installed; null until first checked (#1361). */
  readonly installedPresets = signal<ReadonlySet<string> | null>(null);
  private readonly exitHandlers = new Map<number, () => void>();
  /** A dialog to enable the terminal is open, or its answer is being saved. */
  private enabling = false;

  constructor() {
    if (!this.supported) return;
    this.commands.register({
      id: "new-terminal-tab",
      group: "View",
      title: "New terminal tab",
      when: () => this.workspace.vaultRoot() !== null,
      run: () => this.newTab(),
    });
    for (const preset of TERMINAL_PRESETS) {
      this.commands.register({
        id: preset.commandId,
        group: "View",
        title: preset.commandTitle,
        when: () => this.workspace.vaultRoot() !== null,
        run: () => this.openPreset(preset),
      });
    }
    this.commands.register({
      id: "close-terminal-tab",
      group: "View",
      title: "Close terminal tab",
      when: () => this.open() && this.activeKey() !== null,
      run: () => this.closeTab(),
    });
    this.commands.register({
      id: "toggle-terminal",
      icon: "M4 7l5 5-5 5M12 18h8",
      active: () => this.open(),
      group: "View",
      title: $localize`:@@command.toggleTerminal:Toggle terminal`,
      shortcut: "Mod+`",
      keys: ["Mod+`"],
      when: () => this.workspace.vaultRoot() !== null,
      run: () => this.toggle(),
    });
  }

  /** Shows or hides the panel; the session lives on. While the terminal is off it offers to enable it, then shows the panel. */
  toggle(): void {
    if (!this.supported) return;
    if (this.ready()) {
      this.settings.terminalVisible.update((v) => !v);
      return;
    }
    void this.offerEnable().then((ok) => {
      if (ok) this.settings.terminalVisible.set(true);
    });
  }

  /** Hides the panel; the tabs and their sessions live on. */
  hide(): void {
    this.settings.terminalVisible.set(false);
  }

  /** Opens a tab with its own session and shows it, also the panel. While the terminal is off it offers to enable it first. */
  newTab(): void {
    if (!this.supported) return;
    if (this.ready()) {
      this.showTab();
      return;
    }
    void this.offerEnable().then((ok) => {
      if (ok) this.showTab();
    });
  }

  /**
   * Opens a tab that runs the CLI of `preset` in the vault root. While the terminal is off it offers to
   * enable it first. A missing CLI is found out before: the notice carries the install hint, and a
   * preset of `TERMINAL_PRESETS` opens a tab with the default shell instead. Returns whether the tab of
   * the preset opened.
   */
  async openPreset(preset: TerminalPreset, onExit?: () => void): Promise<boolean> {
    if (!this.supported) return false;
    if (!this.ready() && !(await this.offerEnable())) return false;
    try {
      await this.backend.checkPreset(preset.id);
    } catch (err) {
      this.notice.set(commandErrorMessage(err));
      if (TERMINAL_PRESETS.includes(preset)) this.showTab();
      return false;
    }
    const key = this.showTab(preset);
    if (onExit) this.exitHandlers.set(key, onExit);
    return true;
  }

  /**
   * Opens a tab (title: the skill name) that starts the agent with the call of the skill as its initial
   * prompt (#1123). While the terminal is off it offers to enable it first. The core checks the start
   * before: a missing agent or a refused name rejects with its text for the user and opens nothing.
   * Resolves to false when the user declines to enable the terminal.
   */
  async openSkill(start: SkillStart): Promise<boolean> {
    if (!this.supported) return false;
    if (!this.ready() && !(await this.offerEnable())) return false;
    await this.backend.checkSkill(start);
    this.settings.terminalVisible.set(true);
    this.addTab(null, start);
    return true;
  }

  /** The terminal is on and its setting is saved: an action can run at once. */
  private ready(): boolean {
    return this.settings.terminalEnabled() && !this.enabling;
  }

  /**
   * Asks whether to enable the terminal, with the security warning while it was never confirmed.
   * Resolves to true once it is enabled and saved (the Rust core reads the settings file), and to
   * false when declined or while another such dialog is open.
   */
  private async offerEnable(): Promise<boolean> {
    const confirmed = this.settings.terminalConfirmed();
    return this.exclusively(async () => {
      if (!(await this.confirm(confirmed ? TERMINAL_OFF_QUESTION : TERMINAL_OFF_CONFIRM)))
        return false;
      this.settings.terminalConfirmed.set(true);
      this.settings.terminalEnabled.set(true);
      await this.settings.save();
      return true;
    });
  }

  /** Runs `enable` unless one is running already; then it resolves to false at once. */
  private async exclusively(enable: () => Promise<boolean>): Promise<boolean> {
    if (this.enabling) return false;
    this.enabling = true;
    try {
      return await enable();
    } finally {
      this.enabling = false;
    }
  }

  private confirm(message: string): Promise<boolean> {
    return ask(message, { title: "Enable terminal", okLabel: "Enable", kind: "warning" });
  }

  private showTab(preset: TerminalPreset | null = null): number {
    this.settings.terminalVisible.set(true);
    return this.addTab(preset);
  }

  /** The panel reports that the process of a tab ended; a handler of `openPreset` runs once. */
  ended(key: number): void {
    const handler = this.exitHandlers.get(key);
    this.exitHandlers.delete(key);
    handler?.();
  }

  /**
   * Opens the first tab of a vault once; the panel calls it while it is shown without a tab, with
   * `again` when it was just shown (the last tab was closed before). The tab runs the main agent
   * (#1361): the setting when its CLI is installed, else the first installed preset, else the shell,
   * without a notice; with "Open the terminal with" = Shell it runs the shell.
   */
  seed(again = false): void {
    if ((this.seeded && !again) || this.seeding) return;
    this.seeded = true;
    if (this.settings.terminalOpenWith() === "shell") {
      this.addTab();
      return;
    }
    const generation = this.generation;
    this.seeding = this.refreshInstalled().then((installed) => {
      if (generation !== this.generation) return null;
      this.seeding = null;
      if (this.tabs().length > 0) return null;
      return this.addTab(firstTabPreset(this.settings.terminalMainAgent(), installed));
    });
  }

  /**
   * Text for the session of a tab, by tab key: the panel types it once the program is ready
   * (`TerminalPanelComponent`) and takes it with `takeInput`.
   */
  readonly pendingInput = signal<ReadonlyMap<number, string>>(new Map());

  /**
   * Types `text` into the active tab (#1362), as a paste: nothing is sent with Enter. Shows the panel;
   * with no tab the main agent opens first and gets the text once it is ready. The panel gives the tab
   * the focus. Resolves to false while the terminal is off or not supported.
   */
  async insertText(text: string): Promise<boolean> {
    if (!this.available()) return false;
    this.settings.terminalVisible.set(true);
    let key = this.activeKey();
    if (key === null) {
      this.seed(true);
      key = this.seeding ? await this.seeding : this.activeKey();
    }
    if (key === null || !this.tabs().some((t) => t.key === key)) return false;
    const target = key;
    this.pendingInput.update((m) => new Map(m).set(target, (m.get(target) ?? "") + text));
    return true;
  }

  /** The vault file `path` can be referenced in the terminal: it is in the vault and the panel exists. */
  canReference(path: string | null): boolean {
    return this.available() && vaultRelative(this.workspace.vaultRoot(), path) !== null;
  }

  /** Writes the reference of the vault file `path` (`@path `, quoted when needed) into the active tab (#1362). */
  insertReference(path: string | null): Promise<boolean> {
    const relative = this.available() ? vaultRelative(this.workspace.vaultRoot(), path) : null;
    return relative === null ? Promise.resolve(false) : this.insertText(noteReference(relative));
  }

  /** Takes the text waiting for tab `key`, or null. */
  takeInput(key: number): string | null {
    const text = this.pendingInput().get(key) ?? null;
    if (text !== null)
      this.pendingInput.update((m) => {
        const next = new Map(m);
        next.delete(key);
        return next;
      });
    return text;
  }

  /**
   * Asks the core which CLIs of `TERMINAL_PRESETS` are installed and keeps the answer in
   * `installedPresets`; a failed check counts as none. Once per show of a panel without a tab and when
   * the settings open.
   */
  async refreshInstalled(): Promise<ReadonlySet<string>> {
    if (!this.supported) return new Set();
    const ids = await this.backend
      .installedPresets(TERMINAL_PRESETS.map((p) => p.id))
      .catch(() => [] as string[]);
    const installed: ReadonlySet<string> = new Set(ids);
    this.installedPresets.set(installed);
    return installed;
  }

  private addTab(preset: TerminalPreset | null = null, skill?: SkillStart): number {
    this.seeded = true;
    const key = this.nextKey++;
    const title = skill?.skill ?? preset?.title ?? `Terminal ${key}`;
    const tab: TerminalTab = skill
      ? { key, title, preset: null, skill }
      : { key, title, preset: preset?.id ?? null, icon: preset?.icon };
    this.tabs.update((tabs) => [...tabs, tab]);
    this.activeKey.set(key);
    return key;
  }

  selectTab(key: number): void {
    if (this.tabs().some((t) => t.key === key)) this.activeKey.set(key);
  }

  /** Closes a tab (default: the shown one) and with it its session; the panel stays open, also when it was the last. */
  closeTab(key: number | null = this.activeKey()): void {
    const tabs = this.tabs();
    const index = tabs.findIndex((t) => t.key === key);
    if (index < 0) return;
    const rest = tabs.filter((t) => t.key !== key);
    this.tabs.set(rest);
    this.exitHandlers.delete(key as number);
    this.takeInput(key as number);
    if (this.activeKey() === key)
      this.activeKey.set(rest[Math.min(index, rest.length - 1)]?.key ?? null);
  }

  /** Forgets all tabs, for a new vault or a terminal that is turned off; the next vault starts with one tab again. */
  reset(): void {
    this.tabs.set([]);
    this.activeKey.set(null);
    this.seeded = false;
    this.seeding = null;
    this.generation++;
    this.pendingInput.set(new Map());
    this.exitHandlers.clear();
  }

  /** Turns the terminal on or off; turning it on asks once. Returns whether the setting changed to `value`. */
  async setEnabled(value: boolean): Promise<boolean> {
    if (!this.supported) return false;
    if (value && !this.settings.terminalConfirmed()) {
      const ok = await this.exclusively(() => this.confirm(TERMINAL_CONFIRM));
      if (!ok) return false;
      this.settings.terminalConfirmed.set(true);
    }
    this.settings.terminalEnabled.set(value);
    if (!value) {
      this.settings.terminalVisible.set(false);
      this.reset();
    }
    return true;
  }
}
