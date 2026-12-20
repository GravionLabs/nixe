import { Injectable, computed, signal } from "@angular/core";

import { VIEW_REGISTRATIONS, type ViewRegistrations } from "./plugin-registrations";

/** What the host uses of a view of a plugin (Obsidian's `ItemView`). */
export interface PluginView {
  readonly [VIEW_REGISTRATIONS]?: ViewRegistrations;
  readonly containerEl: HTMLElement;
  getViewType(): string;
  getDisplayText(): string;
  onOpen(): unknown;
  onClose(): unknown;
}

/** The place of a view (Obsidian's `WorkspaceLeaf`): empty until `setViewState` opens one in it. */
export interface PluginLeaf {
  /** The open view; null in an empty leaf. */
  readonly view: PluginView | null;
  /** Opens the registered view of the type, or joins the one that is open; settles after its `onOpen`. */
  setViewState(state: { type: string }): Promise<void>;
  /** Closes the view. */
  detach(): void;
}

export type PluginViewCreator = (leaf: PluginLeaf) => PluginView;

/** An open view as the sidebar shows it. */
export interface PluginPanel {
  /** The id of the view in the activity bar. */
  readonly id: string;
  readonly label: string;
  readonly containerEl: HTMLElement;
}

interface Registration {
  readonly create: PluginViewCreator;
  readonly failed: (err: unknown) => void;
}

/** One view from opening to closing; a closed one is never opened again. */
interface OpenView {
  readonly type: string;
  readonly leaf: PluginLeaf;
  readonly registration: Registration;
  /** Null while the creator runs. */
  view: PluginView | null;
  panel: PluginPanel | null;
  /** `onOpen` was called, so `onClose` is due. */
  onOpenCalled: boolean;
  /** Settles after `onOpen`. */
  opened: Promise<void>;
}

/** The views plugins registered, and the open ones: at most one for each type (docs/plugins.md). */
@Injectable({ providedIn: "root" })
export class PluginViewRegistry {
  private readonly registered = new Map<string, Registration>();
  /** The open views by type. */
  private readonly open = new Map<string, OpenView>();
  /** The view each leaf shows, also after that was closed. */
  private readonly shown = new WeakMap<PluginLeaf, OpenView>();
  private readonly openPanels = signal<readonly PluginPanel[]>([]);

  /** The open views, in the order they were opened. */
  readonly panels = this.openPanels.asReadonly();
  private readonly byId = computed(() => new Map(this.panels().map((p) => [p.id, p])));

  panel(id: string): PluginPanel | undefined {
    return this.byId().get(id);
  }

  /**
   * Registers a type of view; throws when it is taken. `failed` gets the errors of its views.
   * Returns the undo, which closes the view too.
   */
  register(type: string, create: PluginViewCreator, failed: (err: unknown) => void): () => void {
    if (this.registered.has(type)) throw new Error(`The view "${type}" is already registered`);
    this.registered.set(type, { create, failed });
    return () => {
      // First the type: an onClose cannot open the view again.
      this.registered.delete(type);
      this.close(type);
    };
  }

  /** A new, empty leaf. */
  createLeaf(): PluginLeaf {
    const current = () => {
      const shown = this.shown.get(leaf);
      return shown && this.isOpen(shown) ? shown : null;
    };
    const leaf: PluginLeaf = {
      get view() {
        return current()?.view ?? null;
      },
      setViewState: async ({ type }) => {
        const before = current();
        if (before && before.type !== type) this.close(before.type);
        // Obsidian's type of an empty leaf.
        if (type !== "empty") await this.openIn(leaf, type);
      },
      detach: () => {
        const shown = current();
        if (shown) this.close(shown.type);
      },
    };
    return leaf;
  }

  /** The leaf of the open view of a type; a list as in Obsidian. */
  leavesOfType(type: string): PluginLeaf[] {
    const open = this.open.get(type);
    return open ? [open.leaf] : [];
  }

  /** The id of the panel of a leaf; null when it shows no open view. */
  panelId(leaf: PluginLeaf): string | null {
    const shown = this.shown.get(leaf);
    return shown && this.isOpen(shown) ? (shown.panel?.id ?? null) : null;
  }

  closePanel(id: string): void {
    // Only the match: an onClose that opens the view again would be closed endlessly.
    const open = [...this.open.values()].find((o) => o.panel?.id === id);
    if (open) this.close(open.type);
  }

  /** Closes the open view of a type. Waits for nothing: a plugin that hangs keeps no DOM. */
  close(type: string): void {
    const open = this.open.get(type);
    if (!open) return;
    // First, so a detach inside onClose finds nothing to close.
    this.open.delete(type);
    const { view, panel, registration } = open;
    this.openPanels.update((panels) => panels.filter((p) => p !== panel));
    if (open.onOpenCalled && view) void settle(() => view.onClose()).catch(registration.failed);
    // After onClose started, and without waiting for it.
    if (view) release(view, registration);
    view?.containerEl?.remove();
  }

  private isOpen(view: OpenView): boolean {
    return this.open.get(view.type) === view;
  }

  private openIn(leaf: PluginLeaf, type: string): Promise<void> {
    const existing = this.open.get(type);
    if (existing) {
      this.shown.set(leaf, existing);
      return existing.opened;
    }
    const registration = this.registered.get(type);
    if (!registration) return Promise.reject(new Error(`The view "${type}" is not registered`));
    const open: OpenView = {
      type,
      leaf,
      registration,
      view: null,
      panel: null,
      onOpenCalled: false,
      opened: Promise.resolve(),
    };
    // Before the creator runs: it cannot open a second view of the type.
    this.open.set(type, open);
    this.shown.set(leaf, open);
    open.opened = settle(() => this.start(open)).catch((err: unknown) => {
      registration.failed(err);
      if (this.isOpen(open)) this.close(type);
      throw err;
    });
    return open.opened;
  }

  /** Creates the view and runs its `onOpen`. */
  private start(open: OpenView): unknown {
    const { type } = open;
    const view = open.registration.create(open.leaf);
    if (!(view?.containerEl instanceof HTMLElement))
      throw new Error(`The creator of the view "${type}" returned no ItemView`);
    // Detached by its own creator.
    if (!this.isOpen(open)) {
      release(view, open.registration);
      return undefined;
    }
    // A creator can hand out a view that was closed before.
    view[VIEW_REGISTRATIONS]?.open();
    open.view = view;
    const label = view.getDisplayText() || type;
    const panel = { id: `plugin-view:${type}`, label, containerEl: view.containerEl };
    if (!this.isOpen(open)) return undefined;
    open.panel = panel;
    this.openPanels.update((panels) => [...panels, panel]);
    open.onOpenCalled = true;
    return view.onOpen();
  }
}

/** Releases what the view registered. */
function release(view: PluginView, registration: Registration): void {
  for (const err of view[VIEW_REGISTRATIONS]?.release() ?? []) registration.failed(err);
}

/** Runs `action` now; a throw becomes a rejection. */
async function settle(action: () => unknown): Promise<void> {
  await action();
}
