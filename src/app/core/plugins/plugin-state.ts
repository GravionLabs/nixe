import { Injectable, effect, inject, signal, untracked } from "@angular/core";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { open } from "@tauri-apps/plugin-dialog";

import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { WorkspaceService } from "../workspace/workspace.service";
import { type PluginEntry, pluginEntry } from "./plugin-discovery";

/**
 * The plugins of the open vault and which of them are enabled on this machine (#910,
 * docs/plugins.md). A plugin is disabled until the user confirms the warning of `setEnabled`.
 */
@Injectable({ providedIn: "root" })
export class PluginState {
  private readonly workspace = inject(WorkspaceService);
  private readonly confirmation = inject(HxConfirmationService);

  /** The plugin folders of the open vault, sorted by id. */
  readonly plugins = signal<readonly PluginEntry[]>([]);
  /** Why the list could not be read or the last change not be saved. */
  readonly error = signal<string | null>(null);
  /** The vault of `plugins`, as the core names it; null while none is listed. */
  readonly vault = signal<string | null>(null);

  private listing = 0;

  constructor() {
    effect(() => {
      this.workspace.vaultRoot();
      untracked(() => {
        this.clear();
        this.error.set(null);
        void this.refresh();
      });
    });
  }

  /** Reads the plugins of the open vault again. A failure lists none. */
  async refresh(): Promise<void> {
    const request = ++this.listing;
    if (this.workspace.vaultRoot() === null) {
      this.clear();
      return;
    }
    try {
      const list = await backend.pluginsList();
      // A newer request has the say, also one for another vault.
      if (request !== this.listing) return;
      this.vault.set(list.vault);
      this.plugins.set(list.plugins.map(pluginEntry));
      this.error.set(null);
    } catch (err) {
      if (request !== this.listing) return;
      console.warn("plugins cannot be listed", err);
      this.clear();
      this.error.set(commandErrorMessage(err));
    }
  }

  /**
   * Asks for a folder that holds a plugin and lets the core copy it into the vault (desktop). The
   * new plugin is off. A refusal is `error`; a cancelled dialog changes nothing.
   */
  async add(): Promise<void> {
    // The vault the action was used for: the core refuses when another one is open by then.
    const vault = this.vault();
    if (vault === null) return;
    let failure: string | null = null;
    try {
      const folder = await open({ directory: true, multiple: false });
      if (typeof folder !== "string") return;
      await backend.pluginAdd(vault, folder);
    } catch (err) {
      console.warn("the plugin cannot be added", err);
      failure = commandErrorMessage(err);
    }
    await this.refresh();
    if (failure !== null) this.error.set(failure);
  }

  /**
   * Enables or disables a plugin on this machine. Enabling asks first, with a warning, also a
   * plugin whose files changed since it was enabled; an invalid or unknown plugin stays disabled.
   */
  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const plugin = this.plugins().find((p) => p.id === id);
    // The vault the user answers for: the core refuses the change when another one is open by then.
    const vault = this.vault();
    if (!plugin || vault === null || plugin.error !== null || plugin.enabled === enabled) return;
    if (enabled && !(await this.confirm(plugin))) return;
    let failure: string | null = null;
    try {
      // The files the user was asked about: the core refuses when they changed by then.
      await backend.pluginSetEnabled(vault, id, enabled, plugin.sha256);
    } catch (err) {
      console.warn("the plugin state cannot be saved", err);
      failure = commandErrorMessage(err);
    }
    await this.refresh();
    if (failure !== null) this.error.set(failure);
  }

  private confirm(plugin: PluginEntry): Promise<boolean> {
    return this.confirmation.confirmAsync({
      header: $localize`:@@plugins.enable.header:Enable plugin`,
      message: plugin.changed
        ? $localize`:@@plugins.enable.changed:The files of "${plugin.name}:name:" (${plugin.id}:id:) changed since you enabled it, so it is disabled. Enable it again? A plugin runs with the full access of Nixe: it can read, change and delete your files and use the network. Enable it only if you trust the change.`
        : $localize`:@@plugins.enable.message:Enable "${plugin.name}:name:" (${plugin.id}:id:)? A plugin runs with the full access of Nixe: it can read, change and delete your files and use the network. Enable it only if you trust its author.`,
      acceptLabel: $localize`:@@plugins.enable.accept:Enable`,
      acceptSeverity: "danger",
      rejectLabel: $localize`:@@common.cancel:Cancel`,
    });
  }

  private clear(): void {
    this.vault.set(null);
    this.plugins.set([]);
  }
}
