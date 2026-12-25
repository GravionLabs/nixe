import { Injectable, Injector, effect, inject, untracked } from "@angular/core";
import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-app";

import { PluginFailures } from "./plugin-failures";
import type { PluginHost } from "./plugin-host";
import { PluginState } from "./plugin-state";

/** A plugin that should run: the manifest for the host, and what a new run is needed for. */
interface WantedPlugin {
  /** The vault and the hash of the files: another value means another run. */
  readonly run: string;
  /** `PluginList.vault` of the list: the core keeps the data of the plugin to it. */
  readonly vault: string;
  readonly manifest: { id: string; name: string; version: string };
}

/**
 * Keeps the `PluginHost` in step with the plugin list (docs/plugins.md): the confirmed and enabled
 * plugins of the open vault run, and no other. A failed one shows in the list (`PluginFailures`)
 * and is tried again only after it was switched off, or its files or the vault changed. The phones
 * run none (ADR 0023).
 */
@Injectable({ providedIn: "root" })
export class PluginRuntime {
  private readonly state = inject(PluginState);
  private readonly failures = inject(PluginFailures);
  private readonly injector = inject(Injector);

  /** Loaded with the first enabled plugin: it brings the editor and the Obsidian API along. */
  private host: Promise<PluginHost> | null = null;
  /** The runs handed to the host, the failed ones too: `run` by plugin id. */
  private readonly runs = new Map<string, string>();

  constructor() {
    if (getHxPlatformKind(getHxPlatform()) === "mobile") return;
    this.state.follow = async () => {
      // A host that did not load runs nothing; the effect reports it.
      const host = await this.host?.catch(() => null);
      if (host) this.apply(host, this.wanted());
    };
    effect(() => {
      const wanted = this.wanted();
      untracked(() => this.follow(wanted));
    });
  }

  private wanted(): Map<string, WantedPlugin> {
    // Null only while no plugin is listed.
    const vault = this.state.vault() ?? "";
    return new Map(
      this.state
        .plugins()
        .filter((p) => p.enabled)
        .map(({ id, name, version, sha256 }) => [
          id,
          { run: JSON.stringify([vault, sha256]), vault, manifest: { id, name, version } },
        ]),
    );
  }

  private follow(wanted: ReadonlyMap<string, WantedPlugin>): void {
    if (wanted.size === 0 && this.host === null) return;
    this.host ??= import("./plugin-host").then((m) => this.injector.get(m.PluginHost));
    // In the order of the changes; each brings the host to what is wanted by then.
    this.host.then(
      (host) => this.apply(host, this.wanted()),
      (err: unknown) => {
        console.warn("plugins cannot be run", err);
        this.host = null;
        for (const id of wanted.keys()) this.failures.set(id, err);
      },
    );
  }

  /** Waits for no plugin: one that hangs in `onload` or `onunload` holds up no other. */
  private apply(host: PluginHost, wanted: ReadonlyMap<string, WantedPlugin>): void {
    for (const [id, run] of this.runs) {
      if (wanted.get(id)?.run === run) continue;
      this.runs.delete(id);
      // Undoes what the plugin registered at once; never rejects.
      void host.disable(id);
    }
    for (const [id, plugin] of wanted) {
      if (this.runs.has(id)) continue;
      this.runs.set(id, plugin.run);
      // The host marks the plugin failed; the warning goes to the log file.
      host
        .enable(plugin.manifest, plugin.vault)
        .catch((err: unknown) => console.warn(`the plugin "${id}" did not load`, err));
    }
  }
}
