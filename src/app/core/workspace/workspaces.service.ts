import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";

import { DialogService } from "../dialog/dialog.service";
import type { RootArg, VariableChoice, Workspace, WorkspaceRoot } from "../file/backend";
import { backend } from "../file/backend";
import { CommandRegistry } from "../commands/command-registry";
import { basename } from "../markdown/paths";
import { WorkspaceService } from "./workspace.service";
import { commandErrorMessage } from "../i18n/command-error";

/** Command id of "open the saved workspace `name`". */
export const OPEN_WORKSPACE_PREFIX = "open-workspace:";

/** Command id of "ask for the folders of the workspace that are not open to the app". */
export const ALLOW_FOLDERS_COMMAND = "workspace-allow-folders";

/** The roots that exist: the ones the core opens, and the ones it would have to ask for. */
interface CheckedRoots {
  present: WorkspaceRoot[];
  locked: WorkspaceRoot[];
}

/** The roots a workspace opened without, because their location variable has no value here (#496). */
export interface SkippedRoots {
  workspace: string;
  /** The names of the variables, without `$`; each once. */
  variables: string[];
}

/** The one message that names the variables a workspace opened without. */
export function skippedMessage(skipped: SkippedRoots): string {
  const names = skipped.variables.map((v) => `$${v}`).join(", ");
  return skipped.variables.length === 1
    ? $localize`:@@workspace.skippedOne:${names}:names: has no value on this device. The folders that use it are skipped.`
    : $localize`:@@workspace.skippedMany:${names}:names: have no value on this device. The folders that use it are skipped.`;
}

/** The variable of a root whose template did not resolve on this device; null for any other root. */
export function unresolvedVariable(root: WorkspaceRoot): string | null {
  // The core keeps the template as `path` when its variable has no value; `$$x` resolves to `$x`.
  if (!root.template || root.path !== root.template) return null;
  return /^\$([^/\\]+)/.exec(root.template)?.[1] ?? null;
}

/** A folder picked for the workspace that lies below a location variable: the user chooses its form. */
export interface RootChoice {
  /** The absolute path of the picked folder. */
  path: string;
  choices: VariableChoice[];
}

/** A name for a workspace that was not named: the names of its roots. */
export function defaultWorkspaceName(workspace: Workspace): string {
  const names = workspace.roots.map((r) => r.name).join(" + ");
  return (
    names
      .replace(/[/\\:*?"<>|]/g, "-")
      .replace(/^\.+/, "")
      .slice(0, 100) || "Workspace"
  );
}

/**
 * Several folders in one window (#116). The folders added to a vault are stored in it and come back
 * when it opens (#855); a workspace can also be saved by name in the app data directory. Each root keeps its kind; links resolve inside the root, and
 * `[[Root name:Note]]` reaches a note of another root.
 */
@Injectable({ providedIn: "root" })
export class WorkspacesService {
  private readonly dialog = inject(DialogService);
  private readonly workspace = inject(WorkspaceService);
  private readonly commands = inject(CommandRegistry);

  /** The workspace of the window; null while only one folder is open. */
  readonly current = signal<Workspace | null>(null);
  readonly saved = signal<string[]>([]);
  /** The folders search and quick switcher cover; null while the window has one folder. */
  readonly searchRoots = computed<RootArg[] | null>(() => {
    const roots = this.current()?.roots ?? [];
    return roots.length > 1 ? roots.map((r) => ({ path: r.path, name: r.name })) : null;
  });
  /** Counts the finished index passes over the further roots, so searches run again. */
  readonly indexRevision = signal(0);
  /** Set when a workspace opened without some roots; the shell shows one message and clears it. */
  readonly skipped = signal<SkippedRoots | null>(null);
  /** The names of folders a vault stores that the app may not read yet; the shell shows one message. */
  readonly lockedNotice = signal<string[] | null>(null);
  private unregisterAllow: (() => void) | null = null;
  /** Why the stored folders of the opened vault could not be read; the shell shows and clears it. */
  readonly loadFailed = signal<string | null>(null);
  /** Set while the user picks between the absolute path and a `$Variable` form of a folder. */
  readonly rootChoice = signal<RootChoice | null>(null);
  private unregister: (() => void)[] = [];

  constructor() {
    // Another folder in the window ends the workspace (its extra roots are dropped with it) and
    // brings the folders that folder stores.
    effect(() => {
      const first = this.workspace.root();
      untracked(() => {
        const ws = this.current();
        if (ws && !ws.roots.some((r) => r.path === first)) {
          this.current.set(null);
          this.offerAccess([]);
        }
        if (first) void this.restore();
      });
    });
  }

  /** Shows the folders stored in the open vault, unless a workspace is shown already. */
  async restore(): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (!vault || this.holds(vault)) return;
    try {
      const ws = await backend.readVaultWorkspace();
      if (!ws) return;
      // A file of the vault names these folders: nothing is asked without the user's action.
      const roots = await this.checkRoots(ws, false);
      // Another folder or a workspace may have been opened while reading.
      if (this.workspace.vaultRoot() !== vault || this.holds(vault)) return;
      this.report(ws);
      this.apply(ws, roots);
      if (roots.locked.length > 0)
        this.lockedNotice.set(roots.locked.map((r) => r.name || basename(r.path)));
    } catch (err) {
      this.loadFailed.set(commandErrorMessage(err));
    }
  }

  private holds(path: string): boolean {
    return this.current()?.roots.some((r) => r.path === path) ?? false;
  }

  /**
   * Makes `ws` the workspace of the window and shows its `present` roots. The skipped roots stay
   * in `current`, so storing the workspace writes them back untouched.
   */
  private apply(ws: Workspace, { present, locked }: CheckedRoots): void {
    this.current.set(ws);
    this.show({ ...ws, roots: present });
    this.offerAccess(locked);
  }

  /** With `ask` the core asks for a folder it does not know yet; only after a user's action. */
  private async checkRoots(ws: Workspace, ask: boolean): Promise<CheckedRoots> {
    const roots: CheckedRoots = { present: [], locked: [] };
    // One after the other: the questions of the core must not pile up.
    for (const root of ws.roots) {
      if (!(await backend.isDir(root.path))) continue;
      const open = (await backend.requestFolderAccess(root.path, ask)) !== false;
      (open ? roots.present : roots.locked).push(root);
    }
    return roots;
  }

  /** Lists the command that asks for the `locked` roots while there are some. */
  private offerAccess(locked: WorkspaceRoot[]): void {
    this.unregisterAllow?.();
    this.unregisterAllow = null;
    if (locked.length === 0) return;
    this.unregisterAllow = this.commands.register({
      id: ALLOW_FOLDERS_COMMAND,
      group: "File",
      title: $localize`:@@command.allowWorkspaceFolders:Allow access to the folders of the workspace…`,
      run: () => this.allowFolders(),
    });
  }

  /** The user's action for the folders the core has not opened: it asks for each. */
  async allowFolders(): Promise<void> {
    const ws = this.current();
    if (!ws) return;
    const roots = await this.checkRoots(ws, true);
    if (this.current() === ws) this.apply(ws, roots);
  }

  private report(ws: Workspace): void {
    const variables = [
      ...new Set(ws.roots.map(unresolvedVariable).filter((v): v is string => v !== null)),
    ];
    if (variables.length > 0) this.skipped.set({ workspace: ws.name, variables });
  }

  /** Asks for a folder and adds it as a root. */
  async addFolderWithDialog(): Promise<void> {
    const selected = await this.dialog.open({ directory: true, multiple: false });
    if (typeof selected !== "string") return;
    // A folder below a variable offers the variable form; the absolute path stays the default.
    const choices = await backend.workspaceVariableChoices(selected);
    if (choices.length === 0) await this.addFolder(selected);
    else this.rootChoice.set({ path: selected, choices });
  }

  /** Ends the choice: `template` is the `$Name/rest` form, null the absolute path. */
  async chooseRootForm(template: string | null): Promise<void> {
    const pending = this.rootChoice();
    if (!pending) return;
    this.rootChoice.set(null);
    await this.addFolder(template ?? pending.path);
  }

  /** Closes the choice without adding a folder. */
  cancelRootChoice(): void {
    this.rootChoice.set(null);
  }

  /** Adds `path` as a root; the open folder becomes the first root when there is no workspace yet. */
  async addFolder(path: string): Promise<void> {
    let ws = this.current();
    const first = this.workspace.vaultRoot();
    if (!ws) {
      if (!first) throw new Error($localize`:@@workspace.error.openFolder:Open a folder first.`);
      ws = await backend.workspaceAddRoot({ name: "", roots: [] }, first);
    }
    ws = await backend.workspaceAddRoot(ws, path);
    this.apply(ws, await this.checkRoots(ws, false));
    await backend.writeVaultWorkspace(ws);
  }

  /** Takes the folder at `path` out of the workspace and the vault's list; the folder stays. */
  async removeFolder(path: string): Promise<void> {
    const ws = this.current();
    if (!ws || path === this.workspace.vaultRoot()) return;
    const left = { ...ws, roots: ws.roots.filter((r) => r.path !== path) };
    this.apply(left, await this.checkRoots(left, false));
    await backend.writeVaultWorkspace(left);
  }

  /** The name of the root at `path` as links use it; the folder name outside a workspace. */
  rootName(path: string): string {
    return this.current()?.roots.find((r) => r.path === path)?.name || basename(path);
  }

  /**
   * Gives the root at `path` its own name (#497), the prefix of `[[Name:Note]]` links. The backend
   * refuses a name of another root and one that is no link prefix (`:`); the error is thrown.
   * Links under the old name are not rewritten.
   */
  async renameRoot(path: string, name: string): Promise<void> {
    const ws = this.current();
    if (!ws)
      throw new Error($localize`:@@workspace.error.addFolder:Add a folder to the workspace first.`);
    const renamed = await backend.workspaceRenameRoot(ws, path, name);
    this.current.set(renamed);
    this.workspace.renameExtraRoot(path, this.rootName(path));
    await backend.writeVaultWorkspace(renamed);
  }

  /**
   * The note a `[[Root name:Note]]` link or a link inside a further root points to, as an absolute
   * path; `undefined` when the workspace does not decide (no workspace, or an ordinary link of the
   * first root), `null` when it finds no note.
   */
  async resolveLink(target: string, notePath: string | null): Promise<string | null | undefined> {
    const ws = this.current();
    if (!ws) return undefined;
    const prefix = target.includes(":") ? target.slice(0, target.indexOf(":")).trim() : null;
    const named = prefix
      ? ws.roots.some((r) => r.name.toLowerCase() === prefix.toLowerCase())
      : false;
    const from = notePath ? ws.roots.find((r) => notePath.startsWith(`${r.path}/`)) : undefined;
    if (!named && (!from || from.path === this.workspace.vaultRoot())) return undefined;
    const [hit] = await backend.workspaceResolveLinks(ws, from?.path ?? ws.roots[0].path, [target]);
    return hit ? `${hit.root}/${hit.path}` : null;
  }

  /** Saves the workspace under `name` (default: the root names) and lists it as a command. */
  async save(name?: string): Promise<string> {
    const ws = this.current();
    if (!ws)
      throw new Error($localize`:@@workspace.error.addFolder:Add a folder to the workspace first.`);
    const saved = { ...ws, name: name?.trim() || ws.name || defaultWorkspaceName(ws) };
    await backend.workspaceSave(saved);
    this.current.set(saved);
    await this.refreshSaved();
    return saved.name;
  }

  /** Reopens a saved workspace: its first root as the folder, the others below it. */
  async openSaved(name: string): Promise<void> {
    const ws = await backend.workspaceLoad(name);
    // Opening a saved workspace is the user's action, so the core may ask.
    const roots = await this.checkRoots(ws, true);
    const { present } = roots;
    this.report(ws);
    if (present.length === 0)
      throw new Error(
        $localize`:@@workspace.error.noFolder:No folder of the workspace "${name}":name: exists.`,
      );
    await this.workspace.openFolder(present[0].path);
    this.apply(ws, roots);
  }

  async forget(name: string): Promise<void> {
    await backend.workspaceDelete(name);
    if (this.current()?.name === name) this.current.update((w) => (w ? { ...w, name: "" } : w));
    await this.refreshSaved();
  }

  /** Reads the saved workspaces and registers one palette command per workspace. */
  async refreshSaved(): Promise<void> {
    const names = await backend.workspaceList().catch(() => [] as string[]);
    this.saved.set(names);
    for (const off of this.unregister) off();
    this.unregister = names.map((name) =>
      this.commands.register({
        id: `${OPEN_WORKSPACE_PREFIX}${name}`,
        group: "File",
        title: $localize`:@@command.openWorkspace:Open workspace: ${name}:name:`,
        run: () => this.openSaved(name),
      }),
    );
  }

  private show(ws: Workspace): void {
    void this.indexRoots(ws);
    this.workspace.clearExtraRoots();
    const first = this.workspace.vaultRoot();
    for (const root of ws.roots) {
      if (root.path !== first)
        this.workspace.addExtraRoot(root.path, root.name || basename(root.path));
    }
  }

  /** Scans the folders of the workspace so that search finds their notes (#117). */
  private async indexRoots(ws: Workspace): Promise<void> {
    if (ws.roots.length < 2) return;
    try {
      await backend.workspaceIndex(ws.roots.map((r) => ({ path: r.path, name: r.name })));
    } catch (err) {
      console.warn("workspace index failed", err);
    }
    this.indexRevision.update((n) => n + 1);
  }
}
