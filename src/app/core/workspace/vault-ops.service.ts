import { Injectable, inject } from "@angular/core";
import { ask } from "@tauri-apps/plugin-dialog";

import type {
  LinkMoveRequest,
  LinkMoves,
  NewNoteLocation,
  RelinkChange,
  TrashedLink,
  VaultOperation,
} from "../file/backend";
import { backend } from "../file/backend";
import { EditorService } from "../editor/editor.service";
import { commandErrorMessage } from "../i18n/command-error";
import { DocumentService } from "../file/document.service";
import { BookmarksService } from "../bookmarks/bookmarks.service";
import { basename, dirname, joinPath } from "../markdown/paths";
import { folderBase, noteFromLinkTarget, planMove, renamedName, uniqueName } from "./file-ops";
import { TabsService } from "../tabs/tabs.service";
import { vaultRelative } from "../terminal/note-reference";
import { LocalNoteService } from "../graph/local-note.service";
import { type FolderRole, FolderRolesService, roleMoves } from "./folder-roles.service";
import { VaultUndoService } from "./vault-undo.service";
import { WorkspaceService } from "./workspace.service";

/** How long after the last save of `.nixe/config.json` the app asks to rename a role folder (#1092). */
export const ROLE_QUESTION_DELAY_MS = 3000;

/** The text of a new base: one table view that shows the file name, as Obsidian's "Create new base". */
export const NEW_BASE = "views:\n  - type: table\n    name: Table\n    order:\n      - file.name\n";

/** Creating, renaming and deleting notes and folders of the vault, and keeping the UI in step. */
@Injectable({ providedIn: "root" })
export class VaultOpsService {
  private readonly workspace = inject(WorkspaceService);
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);
  private readonly bookmarks = inject(BookmarksService);
  private readonly undo = inject(VaultUndoService);
  private readonly roles = inject(FolderRolesService);
  private readonly tabs = inject(TabsService);
  private readonly localNote = inject(LocalNoteService);

  constructor() {
    this.tabs.savedHook = (path) => void this.configSaved(path).catch(() => undefined);
  }

  /**
   * Changes the folder of `role` to the vault-relative `to` by renaming the folder, with its
   * roles and links (#1092). `from` is the folder to rename when the config names `to` already.
   * `exists`: `to` exists, nothing changed; the role can be mapped to it with `FolderRolesService.set`.
   */
  async renameRoleFolder(role: string, to: string, from?: string): Promise<"renamed" | "exists"> {
    const vault = this.workspace.vaultRoot();
    const old = from ?? this.roles.roles().find((r) => r.role === role)?.path;
    if (!vault || old === undefined)
      throw new Error($localize`:@@workspace.error.noVault:No vault is open.`);
    const [abs, target] = [joinPath(vault, old), joinPath(vault, to)];
    await this.tabs.flushFiles(abs);
    try {
      await backend.renameRoleFolder(role, to, from, this.undo.author());
    } catch (err) {
      if (commandErrorMessage(err).includes("target-exists")) return "exists";
      // The folder may have moved before the roles failed to follow: the UI catches up with the disk.
      if (await backend.pathExists(target).catch(() => false)) this.follow(abs, target);
      await this.changed();
      throw err;
    }
    this.follow(abs, target);
    await this.changed();
    return "renamed";
  }

  /**
   * After the editor or the config editor saved `.nixe/config.json`: a role whose folder changed
   * to one that does not exist while the old one does gets the question to rename the folder.
   * The editor autosaves while the path is typed, so the question waits until the saves stop and
   * compares with the roles from before the first of them, not with the previous save. A save the
   * user asked for passes a `delay` of 0.
   */
  async configSaved(path: string, delay = ROLE_QUESTION_DELAY_MS): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (!vault || path !== `${vault}/.nixe/config.json`) return;
    this.roleBaseline ??= this.roles.roles();
    clearTimeout(this.roleQuestion);
    await this.roles.reload();
    // A save that overlapped this one may have set a timer while the roles reloaded.
    clearTimeout(this.roleQuestion);
    this.roleQuestion = setTimeout(
      () => void this.askRoleRenames(vault).catch(() => undefined),
      delay,
    );
  }

  private roleBaseline: readonly FolderRole[] | null = null;
  private roleQuestion: ReturnType<typeof setTimeout> | undefined;

  private async askRoleRenames(vault: string): Promise<void> {
    const before = this.roleBaseline ?? [];
    this.roleBaseline = null;
    for (const { role, from, to } of roleMoves(before, this.roles.roles())) {
      // Checked one by one: the rename of a parent folder may have moved the next one already.
      const [oldHere, newHere] = await Promise.all([
        backend.pathExists(joinPath(vault, from)),
        backend.pathExists(joinPath(vault, to)),
      ]);
      if (!oldHere || newHere) continue;
      const yes = await ask(
        $localize`:@@workspace.roleRename.message:Rename the folder ${from}:from: to ${to}:to:?`,
        {
          title: $localize`:@@workspace.roleRename.title:Rename folder`,
          okLabel: $localize`:@@workspace.relink.okRename:Rename`,
        },
      );
      if (!yes) continue;
      try {
        await this.renameRoleFolder(role, to, from);
      } catch (err) {
        const message = commandErrorMessage(err);
        console.error(`Renaming the folder of the role ${role} failed:`, message);
        this.tabs.notice.set(
          $localize`:@@workspace.roleRename.failed:Renaming the folder ${from}:from: to ${to}:to: failed: ${message}:error:`,
        );
      }
    }
  }

  /** The folder a new note goes to: `.nixe/config.json`, else the vault root. */
  async newNoteFolder(): Promise<string> {
    const vault = this.workspace.vaultRoot();
    if (!vault) throw new Error($localize`:@@workspace.error.noVault:No vault is open.`);
    const setting: NewNoteLocation = await backend
      .newNoteLocation()
      .catch(() => ({ location: "root", folder: "" }) as NewNoteLocation);
    if (setting.location === "folder" && setting.folder) return joinPath(vault, setting.folder);
    const current = this.doc.path();
    if (setting.location === "current" && current?.startsWith(`${vault}/`)) return dirname(current);
    return vault;
  }

  /**
   * Makes sure `folder` exists before a file goes into it. The vault root exists, and the backend
   * refuses it ("outside the vault"), so it is left alone (#899).
   */
  private async ensureFolder(folder: string): Promise<void> {
    if (folder !== this.workspace.vaultRoot()) await backend.createDir(folder);
  }

  /** `Untitled.md` (numbered if taken) in `dir`; opens it when `open` is set. Returns its path. */
  async createNote(dir?: string, options: { open?: boolean } = {}): Promise<string> {
    const folder = dir ?? (await this.newNoteFolder());
    await this.ensureFolder(folder);
    const name = uniqueName(await this.names(folder), "Untitled", ".md");
    const path = joinPath(folder, name);
    await backend.createFile(path);
    await this.changed();
    if (options.open ?? true) await this.openNote(path);
    return path;
  }

  /**
   * `Untitled.base` (numbered if taken) in `dir`, else in the new-note folder, with one table view
   * of `file.name` (#669). Nothing is overwritten. Returns its path; the caller opens it.
   */
  async createBase(dir?: string): Promise<string> {
    const folder = dir ?? (await this.newNoteFolder());
    await this.ensureFolder(folder);
    const path = joinPath(folder, uniqueName(await this.names(folder), "Untitled", ".base"));
    await backend.createFile(path);
    await backend.replaceTextFile(path, "", NEW_BASE);
    await this.changed();
    return path;
  }

  /**
   * Copies the base `path` to `<Name> copy.base` (numbered if taken) beside it; nothing is
   * overwritten. Returns the path of the copy.
   */
  async duplicateBase(path: string): Promise<string> {
    const dir = dirname(path);
    const stem = basename(path).replace(/\.base$/iu, "");
    const text = await backend.readTextFile(path);
    const copy = joinPath(dir, uniqueName(await this.names(dir), `${stem} copy`, ".base"));
    await backend.createFile(copy);
    await backend.replaceTextFile(copy, "", text);
    await this.changed();
    return copy;
  }

  /**
   * `<Folder>.base` (numbered if taken) in `dir`, filtered to that folder, with one table view of
   * `file.name` and the five most used properties of its notes (#1020). Returns its path; the caller
   * opens it. A folder outside the vault gets a plain new base.
   */
  async createFolderBase(dir: string): Promise<string> {
    const vault = this.workspace.vaultRoot();
    if (!vault || !dir.startsWith(`${vault}/`)) return this.createBase(dir);
    const folder = dir.slice(vault.length + 1);
    const used = await backend.properties(folder).catch(() => []);
    const text = folderBase(
      folder,
      used.slice(0, 5).map((p) => p.name),
    );
    const path = joinPath(dir, uniqueName(await this.names(dir), basename(dir), ".base"));
    await backend.createFile(path);
    await backend.replaceTextFile(path, "", text);
    await this.changed();
    return path;
  }

  /**
   * Creates the note a wikilink points to and opens it; null for an empty target. `from` is the
   * note with the link (absolute): `./` and `../` lead from it, and throw when they leave the vault.
   */
  async createNoteForLink(target: string, from?: string | null): Promise<string | null> {
    const vault = this.workspace.vaultRoot();
    if (!vault) return null;
    const note = noteFromLinkTarget(target, from ? vaultRelative(vault, from) : undefined);
    if (note === "outside")
      throw new Error($localize`:@@error.outsideVault:The path is outside the vault`);
    if (!note) return null;
    let folder: string;
    if (note.folder) folder = joinPath(vault, note.folder);
    else folder = note.relative ? vault : await this.newNoteFolder();
    await this.ensureFolder(folder);
    const path = joinPath(folder, note.name);
    await backend.createFile(path);
    await this.changed();
    await this.openNote(path);
    return path;
  }

  /** A new folder in `dir`: `name`, which the caller has checked, else `Untitled`. */
  async createFolder(dir: string, name?: string): Promise<string> {
    const path = joinPath(dir, name ?? uniqueName(await this.names(dir), "Untitled", ""));
    await backend.createDir(path);
    await this.changed();
    return path;
  }

  /**
   * Renames or moves a note or folder; links to it are rewritten by the backend. The notes that
   * change are listed first. In a Git vault the rename is one commit that Undo takes back.
   * Returns the new path, or `path` when the user declines.
   */
  async rename(path: string, typed: string): Promise<string> {
    const name = renamedName(basename(path), typed);
    if (!name) throw new Error($localize`:@@workspace.error.invalidName:That is not a valid name.`);
    const to = joinPath(dirname(path), name);
    if (to === path) return path;
    await this.editor.handle?.flush();
    const folder = await backend.isDir(path);
    const changes = await backend.relinkPreview(path, to).catch(() => [] as RelinkChange[]);
    if (changes.length > 0 && !(await this.confirmRelink(changes, "Rename", folder))) return path;
    const operation = await this.apply(path, to);
    await this.changed();
    this.undo.offer(operation);
    return to;
  }

  /**
   * Renames or moves the note `path` to `to` and rewrites the links to it, like `rename`. `before`
   * runs once the user agreed to that and before the note moves. False when the user declines.
   */
  async relocate(path: string, to: string, before: () => Promise<void>): Promise<boolean> {
    await this.editor.handle?.flush();
    const changes = await backend.relinkPreview(path, to).catch(() => [] as RelinkChange[]);
    const verb = dirname(path) === dirname(to) ? "Rename" : "Move";
    if (changes.length > 0 && !(await this.confirmRelink(changes, verb, false))) return false;
    await before();
    const operation = await this.apply(path, to);
    await this.changed();
    this.undo.offer(operation);
    return true;
  }

  /**
   * Moves notes and folders into the folder `dir`; links to them are rewritten. Nothing is moved
   * when a name is taken in `dir`; when links change, the notes are listed first. Returns the new
   * paths, empty when the user declines or nothing has to move.
   */
  async move(paths: readonly string[], dir: string): Promise<string[]> {
    const moves = planMove(paths, dir);
    if (moves.length === 0) return [];
    const taken = new Set((await this.names(dir)).map((n) => n.toLowerCase()));
    const clashes: string[] = [];
    for (const m of moves) {
      const name = basename(m.to);
      if (taken.has(name.toLowerCase()) || (await backend.pathExists(m.to))) clashes.push(name);
    }
    if (clashes.length > 0) {
      throw new Error(
        clashes.length === 1
          ? $localize`:@@workspace.move.clashOne:Not moved: ${clashes.join(", ")}:names: already exists in ${basename(dir)}:folder:.`
          : $localize`:@@workspace.move.clashMany:Not moved: ${clashes.join(", ")}:names: already exist in ${basename(dir)}:folder:.`,
      );
    }
    await this.editor.handle?.flush();
    const changes = new Map<string, RelinkChange>();
    for (const m of moves) {
      for (const c of await backend.relinkPreview(m.from, m.to).catch(() => [] as RelinkChange[])) {
        changes.set(c.path, c);
      }
    }
    if (changes.size > 0 && !(await this.confirmRelink([...changes.values()], "Move"))) return [];
    const last = () => backend.lastVaultOperation().catch(() => null);
    const before = await last();
    let made: VaultOperation | null = null;
    try {
      for (const m of moves) made = (await this.apply(m.from, m.to)) ?? made;
    } catch (err) {
      // A move that failed after it was committed (a note kept its old link) returned no commit.
      const after = await last();
      if (after && after.id !== before?.id) made = after;
      throw err;
    } finally {
      await this.changed();
      this.undo.offer(made);
    }
    return moves.map((m) => m.to);
  }

  /**
   * Moves everything in the collection of links `collection` into its parent and removes the
   * folder; the links are rewritten by the backend. In a Git vault one commit that Undo takes back.
   */
  async dissolveCollection(collection: string): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (!vault) throw new Error($localize`:@@workspace.error.noVault:No vault is open.`);
    await this.editor.handle?.flush();
    // `collection` is relative to the links folder: every tab of the vault writes its text first.
    await this.tabs.flushFiles(vault);
    let made: VaultOperation | null = null;
    try {
      const { value: moved, operation } = await backend.dissolveCollection(
        collection,
        this.undo.author(),
      );
      made = operation;
      for (const { from, to } of moved) {
        this.follow(joinPath(vault, from), joinPath(vault, to));
      }
    } finally {
      await this.changed();
      this.undo.offer(made);
    }
  }

  /**
   * Moves several link notes (paths relative to the vault) with their archive files as one
   * operation (#1028): in a Git vault one commit. When links to them change, the notes are listed
   * once for all of them first (`confirm`, else they are rewritten without asking, as Undo does).
   * Null when the user declines; else what moved and what did not.
   */
  async moveLinks(moves: LinkMoveRequest[], confirm = true): Promise<LinkMoves | null> {
    const vault = this.workspace.vaultRoot();
    if (!vault) throw new Error($localize`:@@workspace.error.noVault:No vault is open.`);
    await this.editor.handle?.flush();
    if (confirm) {
      const changes = new Map<string, RelinkChange>();
      for (const m of moves) {
        const to = m.to ?? joinPath(m.folder ?? "", basename(m.from));
        if (to === m.from) continue;
        const preview = await backend
          .relinkPreview(joinPath(vault, m.from), joinPath(vault, to))
          .catch(() => [] as RelinkChange[]);
        for (const c of preview) {
          const known = changes.get(c.path);
          changes.set(c.path, known ? { ...c, links: known.links + c.links } : c);
        }
      }
      if (changes.size > 0 && !(await this.confirmRelink([...changes.values()], "Move"))) {
        return null;
      }
    }
    for (const m of moves) await this.tabs.flushFiles(joinPath(vault, m.from));
    try {
      const done = await backend.moveLinks(moves, this.undo.author());
      for (const { from, to } of done.moved) {
        this.follow(joinPath(vault, from), joinPath(vault, to));
      }
      return done;
    } finally {
      await this.changed();
    }
  }

  /**
   * Moves several link notes and their archive files to the trash as one operation (#1028). Raises
   * no Undo of its own: the caller offers one that runs `restoreLinks`.
   */
  async trashLinks(
    notes: { path: string; archive: string[] }[],
  ): ReturnType<typeof backend.trashLinks> {
    const vault = this.workspace.vaultRoot();
    if (!vault) throw new Error($localize`:@@workspace.error.noVault:No vault is open.`);
    // Pending text is written first, so closing an editor cannot recreate the note afterwards.
    for (const n of notes) await this.tabs.flushFiles(joinPath(vault, n.path));
    try {
      const done = await backend.trashLinks(notes, this.undo.author());
      this.tabs.closeFileTabs(done.trashed.map((t) => joinPath(vault, t.path)));
      return done;
    } finally {
      await this.changed();
    }
  }

  /** Puts the link notes `trashLinks` moved to the trash back, as one operation. */
  async restoreLinks(notes: TrashedLink[]): ReturnType<typeof backend.restoreLinks> {
    try {
      return await backend.restoreLinks(notes, this.undo.author());
    } finally {
      await this.changed();
    }
  }

  /**
   * Renames on disk and brings the bookmarks and the tabs along. Returns the commit of the
   * rename, `null` when it made none.
   */
  private async apply(path: string, to: string): Promise<VaultOperation | null> {
    // Every tab of the entry writes its text first: none may write it to the old path afterwards.
    await this.tabs.flushFiles(path);
    const { operation } = await backend.renamePath(path, to, this.undo.author());
    this.follow(path, to);
    return operation;
  }

  /** Brings the bookmarks and the tabs (notes and back/forward lists) along with an entry that moved. */
  private follow(path: string, to: string): void {
    const [relFrom, relTo] = [this.bookmarks.relative(path), this.bookmarks.relative(to)];
    if (relFrom !== null && relTo !== null) this.bookmarks.renamed(relFrom, relTo);
    this.tabs.renameFileTabs(path, to);
    this.localNote.renamed(path, to);
  }

  /**
   * Moves a note or folder to the trash. A folder with a role keeps the role (it is only marked
   * missing); the returned text warns about it, `null` when there is nothing to warn about.
   */
  async trash(path: string): Promise<string | null> {
    const { warning } = await this.trashEntry(path, true);
    return warning;
  }

  /**
   * Like `trash`, but raises no Undo of its own: the caller offers one that puts `trashed` back
   * (`restore`). Returns the path in `.trash/`.
   */
  async trashRestorable(path: string): Promise<string> {
    return (await this.trashEntry(path, false)).trashed;
  }

  /** Moves the entry `trashed` of `.trash/` back to `path`; fails rather than replace anything. */
  async restore(trashed: string, path: string): Promise<void> {
    await backend.renamePath(trashed, path, this.undo.author());
    await this.changed();
  }

  private async trashEntry(
    path: string,
    offer: boolean,
  ): Promise<{ warning: string | null; trashed: string }> {
    const warning = this.roles.deleteWarning(path);
    // Pending text is written first, so closing an editor cannot recreate the note afterwards.
    await this.tabs.flushFiles(path);
    const { value: trashed, operation } = await backend.trashPath(path, this.undo.author());
    // Its tabs in either pane show no note any more (#1595).
    this.tabs.closeFileTabs([path]);
    await this.changed();
    if (offer) this.undo.offer(operation);
    return { warning, trashed };
  }

  private confirmRelink(changes: RelinkChange[], verb = "Rename", folder = true): Promise<boolean> {
    const shown = changes.slice(0, 10).map((c) => `• ${c.path} (${c.links})`);
    if (changes.length > shown.length)
      shown.push(
        $localize`:@@workspace.relink.more:… and ${changes.length - shown.length}:count: more`,
      );
    return ask(
      $localize`:@@workspace.relink.message:Links in ${changes.length}:count: note(s) will be updated:\n\n${shown.join("\n")}:list:`,
      {
        title:
          verb === "Move"
            ? $localize`:@@workspace.relink.titleMove:Move`
            : folder
              ? $localize`:@@workspace.relink.titleRenameFolder:Rename folder`
              : $localize`:@@workspace.relink.titleRenameNote:Rename note`,
        okLabel:
          verb === "Move"
            ? $localize`:@@workspace.relink.okMove:Move`
            : $localize`:@@workspace.relink.okRename:Rename`,
      },
    );
  }

  reveal(path: string): Promise<void> {
    return backend.revealPath(path);
  }

  private async openNote(path: string): Promise<void> {
    await this.editor.handle?.flush();
    await this.doc.open(path);
  }

  private async names(dir: string): Promise<string[]> {
    // All files shown: a name taken by a hidden file, or a folder the tree leaves out, is taken too.
    const entries = await backend.listDir(dir, { hidden: [], showAll: true }).catch(() => []);
    return entries.map((e) => e.name);
  }

  private async changed(): Promise<void> {
    await this.workspace.reloadTree();
    // A rename or move rewrote the paths of the roles, a deletion left them missing.
    await this.roles.reload();
  }
}
