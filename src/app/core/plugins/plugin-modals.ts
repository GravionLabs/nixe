import { Injectable, signal } from "@angular/core";

/** An open dialog of a plugin (Obsidian's `Modal`). */
export interface PluginModalEntry {
  readonly containerEl: HTMLElement;
  /** Closes the modal of the plugin, which runs its `onClose`. */
  close(): void;
}

/** The open dialogs of the plugins, which `app-plugin-modal` shows over the app. */
@Injectable({ providedIn: "root" })
export class PluginModals {
  private readonly entries = signal<readonly PluginModalEntry[]>([]);
  /** In the order they were opened. */
  readonly open = this.entries.asReadonly();

  /** Returns the function that takes the dialog away. */
  show(containerEl: HTMLElement, close: () => void): () => void {
    const entry: PluginModalEntry = { containerEl, close };
    this.entries.update((open) => [...open, entry]);
    return () => this.entries.update((open) => open.filter((e) => e !== entry));
  }
}
