import { Injectable, Injector, effect, inject, signal, untracked } from "@angular/core";

import { type VaultChange, backend } from "../file/backend";
import { NoteEditService } from "../file/note-edit.service";
import { splitFrontmatter } from "../markdown/frontmatter";
import { editFrontmatter } from "../markdown/frontmatter-edit";
import { IndexService } from "../index/index.service";
import { dirname, isMarkdownPath, joinPath, toSlashes } from "../markdown/paths";
import { resolveWikilink } from "../markdown/wikilink-resolver";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { remapPath } from "../workspace/file-ops";
import { WorkspaceService } from "../workspace/workspace.service";
import { type PluginEventRef, PluginEvents } from "./plugin-events";
import { type CachedMetadata, noteMetadata } from "./plugin-metadata";
import { type TAbstractFile, TFile, TFolder } from "./vault-files";

/** The files the core lets the app write (`write.rs`). */
const WRITABLE = /\.(?:md|markdown|mdown|mkd|txt|base)$/i;
/** How many notes are read at once to fill the metadata cache. */
const READERS = 4;

type Handler = (...args: never[]) => unknown;

/** `app.vault` of a plugin; every path is relative to the vault. */
export interface ObsidianVault {
  getMarkdownFiles(): TFile[];
  getAbstractFileByPath(path: string): TAbstractFile | null;
  read(file: TFile): Promise<string>;
  cachedRead(file: TFile): Promise<string>;
  modify(file: TFile, data: string): Promise<void>;
  create(path: string, data: string): Promise<TFile>;
  delete(file: TAbstractFile): Promise<void>;
  rename(file: TAbstractFile, newPath: string): Promise<void>;
  on(name: string, callback: Handler, ctx?: unknown): PluginEventRef;
  offref(ref: PluginEventRef): void;
}

/** `app.fileManager` of a plugin. */
export interface ObsidianFileManager {
  processFrontMatter(
    file: TFile,
    fn: (frontmatter: Record<string, unknown>) => void,
  ): Promise<void>;
}

/** `app.metadataCache` of a plugin. */
export interface ObsidianMetadataCache {
  getFileCache(file: TFile): CachedMetadata | null;
  getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null;
  on(name: string, callback: Handler, ctx?: unknown): PluginEventRef;
  offref(ref: PluginEventRef): void;
}

/**
 * `path` when it names an entry of the vault by a relative path. Refused: an absolute path, `..`,
 * and everything hidden (`.git`, `.nixe`, `.trash`), which is no part of the vault for a plugin.
 * The core checks every path again, with links resolved.
 */
export function vaultPath(path: unknown): string {
  const slashed = typeof path === "string" ? toSlashes(path) : "";
  if (
    /^[A-Za-z]:/.test(slashed) ||
    slashed.split("/").some((part) => part === "" || part.startsWith("."))
  )
    throw new Error(`Not a path of the vault: ${String(path)}`);
  return slashed;
}

function isVaultPath(path: unknown): path is string {
  try {
    vaultPath(path);
    return true;
  } catch {
    return false;
  }
}

/** The vault folder of `path`; empty for the vault itself. */
const folderOf = (path: string) => (path.includes("/") ? dirname(path) : "");

/**
 * The files and the metadata of the open vault for plugins (docs/plugins.md): the tree of `TFile`
 * and `TFolder`, and the parsed metadata of every note, because Obsidian answers both at once.
 * Kept only while a plugin is enabled (`attach`).
 */
@Injectable({ providedIn: "root" })
export class PluginVault {
  private readonly workspace = inject(WorkspaceService);
  private readonly index = inject(IndexService);
  private readonly notes = inject(NoteEditService);
  private readonly ops = inject(VaultOpsService);
  private readonly injector = inject(Injector);

  private readonly vaultEvents = new PluginEvents();
  private readonly cacheEvents = new PluginEvents();

  private users = 0;
  private release: () => void = () => {};

  /** The vault of the state below; null when none is open. */
  private vault: string | null = null;
  /** Moves with `vault`: what was started before is not for the state below. */
  private epoch = 0;
  private root = new TFolder("/");
  private readonly entries = new Map<string, TAbstractFile>();
  /** The paths of the files in `entries`; null after a change, until a link is resolved. */
  private paths: string[] | null = null;
  /** Counts the changes of the entries, for whoever waits for a file the vault does not know yet. */
  private readonly changes = signal(0);
  private readonly caches = new Map<TFile, CachedMetadata>();
  /** The number of the last read of each note: an older one that ends later is dropped. */
  private readonly reads = new Map<TFile, number>();
  private lastRead = 0;
  /** The notes a plugin asked for before they were read: `changed` tells when they are. */
  private readonly missed = new Set<TFile>();
  /** The batches of changes, one after the other. */
  private applying: Promise<void> = Promise.resolve();

  /** Follows the open vault until the returned function was called by everyone who attached. */
  attach(): () => void {
    if (this.users++ === 0) {
      const stop = this.index.onChanges((changes) => this.onChanges(changes));
      const follow = effect(
        () => {
          this.workspace.vaultRoot();
          untracked(() => this.sync());
        },
        { injector: this.injector },
      );
      this.release = () => {
        stop();
        follow.destroy();
        this.reset(null);
      };
    }
    let attached = true;
    return () => {
      if (!attached) return;
      attached = false;
      if (--this.users === 0) this.release();
    };
  }

  /** `app.vault`, `app.metadataCache` and `app.fileManager` of one plugin; `onDisable` gets what detaches its handlers. */
  api(onDisable: (undo: () => void) => () => void): {
    vault: ObsidianVault;
    metadataCache: ObsidianMetadataCache;
    fileManager: ObsidianFileManager;
  } {
    const eventsOf = (events: PluginEvents) => ({
      on: (name: string, callback: Handler, ctx?: unknown) => {
        const ref = events.on(name, callback, ctx);
        events.keep(ref, onDisable);
        return ref;
      },
      offref: (ref: PluginEventRef) => events.offref(ref),
    });
    return {
      fileManager: {
        processFrontMatter: (file, fn) => this.processFrontMatter(file, fn),
      },
      vault: {
        ...eventsOf(this.vaultEvents),
        getMarkdownFiles: () => this.markdownFiles(),
        getAbstractFileByPath: (path) => this.entry(path),
        read: (file) => this.read(file),
        cachedRead: (file) => this.read(file),
        modify: (file, data) => this.modify(file, data),
        create: (path, data) => this.create(path, data),
        delete: (file) => this.delete(file),
        rename: (file, newPath) => this.rename(file, newPath),
      },
      metadataCache: {
        ...eventsOf(this.cacheEvents),
        getFileCache: (file) => this.fileCache(file),
        getFirstLinkpathDest: (linkpath, sourcePath) => this.linkDest(linkpath, sourcePath),
      },
    };
  }

  /** Moves with every change of the files; read it to be rerun when one arrives. */
  revision(): number {
    return this.changes();
  }

  /** The absolute path `path` lies in the open vault. */
  holds(path: string): boolean {
    this.sync();
    return this.vault !== null && path.startsWith(`${this.vault}/`);
  }

  /** The file at the absolute path `path`; null when it is none of the vault. */
  fileAt(path: string): TFile | null {
    this.sync();
    const prefix = `${this.vault}/`;
    if (this.vault === null || !path.startsWith(prefix)) return null;
    const entry = this.entries.get(path.slice(prefix.length));
    return entry instanceof TFile ? entry : null;
  }

  /** The absolute path of a file of the vault; null when none is open or the path is none of it. */
  absolutePath(file: TFile): string | null {
    try {
      return this.absolute(file?.path);
    } catch {
      return null;
    }
  }

  // --- vault ---

  private markdownFiles(): TFile[] {
    this.sync();
    return this.files().filter((f) => isMarkdownPath(f.path));
  }

  private entry(path: string): TAbstractFile | null {
    this.sync();
    if (path === "/") return this.root;
    return this.entries.get(path) ?? null;
  }

  private async read(file: TFile): Promise<string> {
    return backend.readVaultFile(this.absolute(file?.path));
  }

  private async modify(file: TFile, data: string): Promise<void> {
    const path = this.absolute(file?.path);
    const text = textOf(data);
    // Refuses a path that a link leads out of the vault; the write alone also takes the folder of
    // an open note that is in no vault.
    await backend.readVaultFile(path);
    await this.notes.editText(path, () => text);
  }

  /**
   * Like `modify`, but `fn` changes the front matter of the text as it is now (that of the editor,
   * with its unsaved changes), so nothing else of the note is touched.
   */
  private async processFrontMatter(
    file: TFile,
    fn: (frontmatter: Record<string, unknown>) => void,
  ): Promise<void> {
    const path = this.absolute(file?.path);
    if (!isMarkdownPath(path)) throw new Error(`Not a note: ${file.path}`);
    await backend.readVaultFile(path);
    await this.notes.editText(path, (text) => changeFrontMatter(text, fn));
  }

  private async create(path: string, data: string): Promise<TFile> {
    const absolute = this.absolute(path);
    const rel = vaultPath(path);
    const text = textOf(data);
    if (!WRITABLE.test(rel)) throw new Error(`Not a note file: ${rel}`);
    const epoch = this.epoch;
    await backend.createFile(absolute);
    if (text !== "") await backend.replaceTextFile(absolute, "", text);
    if (epoch !== this.epoch) throw new Error("The vault was closed meanwhile");
    return this.addFile(rel);
  }

  /** Moves the file or folder to `.trash/` of the vault. */
  private async delete(file: TAbstractFile): Promise<void> {
    const absolute = this.absolute(file?.path);
    const rel = vaultPath(file.path);
    const epoch = this.epoch;
    await this.ops.trash(absolute);
    if (epoch === this.epoch) this.remove(rel);
  }

  /** The links to the file follow; the user is asked when notes change by that. */
  private async rename(file: TAbstractFile, newPath: string): Promise<void> {
    const from = this.absolute(file?.path);
    const to = this.absolute(newPath);
    const [relFrom, relTo] = [vaultPath(file.path), vaultPath(newPath)];
    if (from === to) return;
    const epoch = this.epoch;
    if (!(await this.ops.relocate(from, to, () => Promise.resolve())))
      throw new Error(`Not renamed: ${relFrom}`);
    if (epoch === this.epoch) this.move(relFrom, relTo);
  }

  /** The absolute path of `path`; throws when it is not inside the vault or none is open. */
  private absolute(path: unknown): string {
    this.sync();
    const rel = vaultPath(path);
    if (this.vault === null) throw new Error("No vault is open");
    return joinPath(this.vault, rel);
  }

  // --- metadata cache ---

  private fileCache(file: TFile): CachedMetadata | null {
    this.sync();
    // A plugin can pass anything, also the stub of an API that is not mapped.
    const entry = this.entries.get(file?.path);
    if (!(entry instanceof TFile) || !isMarkdownPath(entry.path)) return null;
    const cache = this.caches.get(entry);
    if (cache) return cache;
    this.missed.add(entry);
    if (!this.reads.has(entry)) void this.load(entry, false);
    return null;
  }

  /** The file a link of the note `sourcePath` leads to; of several, the one closest to the note. */
  private linkDest(linkpath: string, sourcePath: string): TFile | null {
    this.sync();
    const link = toSlashes(linkpath).split("#")[0]!.trim();
    const at = (path: string) => {
      const entry = this.entries.get(path);
      return entry instanceof TFile ? entry : null;
    };
    if (link === "") return at(sourcePath);
    const folder = folderOf(sourcePath);
    const beside = [joinPath(folder, `${link}.md`), joinPath(folder, link)];
    if (link.startsWith("/")) beside.length = 0;
    const relative = beside.map(at).find((f) => f !== null) ?? null;
    if (/^\.\.?\//.test(link)) return relative;

    const target = link.replace(/^\/+/, "");
    // The same array until the entries change: the resolver prepares a file list once.
    this.paths ??= this.files().map((f) => f.path);
    const unique = resolveWikilink(target, this.paths);
    // A path from the vault root comes before one from the folder of the note.
    if (unique !== null && (unique === target || unique === `${target}.md`)) return at(unique);
    if (relative) return relative;
    if (unique !== null) return at(unique);
    const names = [`${target}.md`, target].map((n) => `/${n.toLowerCase()}`);
    const matches = this.files().filter((f) =>
      names.some((n) => `/${f.path.toLowerCase()}`.endsWith(n)),
    );
    return (
      matches.sort((a, b) => a.path.length - b.path.length || (a.path < b.path ? -1 : 1))[0] ?? null
    );
  }

  /** Reads the note into the cache; `changed` follows with `announce` or when a plugin waits for it. */
  private async load(file: TFile, announce: boolean): Promise<void> {
    if (this.vault === null) return;
    const read = ++this.lastRead;
    this.reads.set(file, read);
    if (announce) this.missed.add(file);
    const current = () => this.reads.get(file) === read;
    let text: string;
    try {
      text = await backend.readVaultFile(joinPath(this.vault, file.path));
    } catch {
      // Gone or unreadable: the next one who asks tries again.
      if (current()) this.reads.delete(file);
      return;
    }
    if (!current()) return;
    const cache = noteMetadata(text);
    this.caches.set(file, cache);
    if (this.missed.delete(file)) this.cacheEvents.trigger("changed", file, text, cache);
  }

  /** Reads every note that was not read yet, in the background. */
  private fill(): void {
    const epoch = this.epoch;
    const queue = this.markdownFiles().reverse();
    const reader = async () => {
      for (let file = queue.pop(); file; file = queue.pop()) {
        if (epoch !== this.epoch) return;
        if (!this.reads.has(file) && this.entries.get(file.path) === file)
          await this.load(file, false);
      }
    };
    for (let i = 0; i < READERS; i++) void reader();
  }

  // --- the state ---

  /** Starts over when another vault was opened. */
  private sync(): void {
    const vault = this.workspace.vaultRoot();
    if (this.users === 0 || vault === this.vault) return;
    this.reset(vault);
    for (const path of this.workspace.vaultFiles() ?? [])
      if (isVaultPath(path)) this.addFile(path, false);
    if (vault !== null) this.fill();
  }

  private reset(vault: string | null): void {
    this.vault = vault;
    this.epoch++;
    this.root = new TFolder("/");
    this.entries.clear();
    this.touch();
    this.caches.clear();
    this.reads.clear();
    this.missed.clear();
  }

  private files(): TFile[] {
    return [...this.entries.values()].filter((e) => e instanceof TFile);
  }

  private onChanges(changes: readonly VaultChange[]): void {
    this.sync();
    const epoch = this.epoch;
    this.applying = this.applying.then(async () => {
      for (const change of changes) {
        if (epoch !== this.epoch) return;
        await this.apply(change, epoch);
      }
    });
  }

  /** A change of the disk; what a plugin did through `app.vault` is known already. */
  private async apply({ path, kind, from }: VaultChange, epoch: number): Promise<void> {
    if (kind === "rename" && from !== undefined && from !== path) {
      const parent = this.entries.get(from)?.parent ?? null;
      if (isVaultPath(from) && isVaultPath(path)) this.move(from, path);
      else {
        this.remove(from);
        if (isVaultPath(path)) this.addFile(path);
      }
      await this.prune(parent, epoch);
      return;
    }
    if (!isVaultPath(path)) return;
    if (kind === "remove") {
      const parent = this.entries.get(path)?.parent ?? null;
      this.remove(path);
      await this.prune(parent, epoch);
      return;
    }
    const entry = this.entries.get(path);
    if (entry instanceof TFolder) return;
    if (entry instanceof TFile) {
      if (kind === "modify") this.vaultEvents.trigger("modify", entry);
      this.refresh(entry);
      return;
    }
    // An empty folder is reported like a file.
    const folder =
      !isMarkdownPath(path) &&
      (await backend.isDir(joinPath(this.vault ?? "", path)).catch(() => false));
    if (epoch !== this.epoch) return;
    if (folder) this.addFolder(path, true);
    else this.addFile(path);
  }

  private refresh(file: TFile): void {
    if (isMarkdownPath(file.path)) void this.load(file, true);
    else {
      this.caches.delete(file);
      this.reads.delete(file);
    }
  }

  /** The file at `path`, added when it is new; `announce` tells the plugins. */
  private addFile(path: string, announce = true): TFile {
    const known = this.entries.get(path);
    if (known instanceof TFile) {
      if (announce) this.refresh(known);
      return known;
    }
    const file = new TFile(path);
    this.link(file, announce);
    if (announce) {
      this.vaultEvents.trigger("create", file);
      this.refresh(file);
    }
    return file;
  }

  private addFolder(path: string, announce: boolean): TFolder {
    if (path === "") return this.root;
    const known = this.entries.get(path);
    if (known instanceof TFolder) return known;
    const folder = new TFolder(path);
    this.link(folder, announce);
    if (announce) this.vaultEvents.trigger("create", folder);
    return folder;
  }

  /** Puts the entry into the folder its path names. */
  private link(entry: TAbstractFile, announce: boolean): void {
    entry.parent = this.addFolder(folderOf(entry.path), announce);
    entry.parent.children.push(entry);
    this.entries.set(entry.path, entry);
    this.touch();
  }

  private touch(): void {
    this.paths = null;
    untracked(() => this.changes.update((n) => n + 1));
  }

  private unlink(entry: TAbstractFile): void {
    const siblings = entry.parent?.children;
    const index = siblings?.indexOf(entry) ?? -1;
    if (index >= 0) siblings?.splice(index, 1);
    entry.parent = null;
  }

  /** The entry at `path` is gone, and everything below it. */
  private remove(path: string): void {
    const entry = this.entries.get(path);
    if (!entry) return;
    const gone = this.below(entry).reverse();
    this.unlink(entry);
    for (const e of gone) {
      this.entries.delete(e.path);
      if (e instanceof TFile) {
        this.caches.delete(e);
        this.reads.delete(e);
        this.missed.delete(e);
      }
    }
    this.touch();
    for (const e of gone) this.vaultEvents.trigger("delete", e);
  }

  /** The entry at `from` is at `to` now, with everything below it. */
  private move(from: string, to: string): void {
    const entry = this.entries.get(from);
    if (!entry || this.entries.has(to)) {
      // The disk changed before: both ends are brought in line.
      this.remove(from);
      if (!(this.entries.get(to) instanceof TFolder)) this.addFile(to);
      return;
    }
    const moved = this.below(entry).map((e) => ({ e, old: e.path }));
    this.unlink(entry);
    for (const { old } of moved) this.entries.delete(old);
    for (const { e, old } of moved) {
      e.setPath(remapPath(old, from, to));
      this.entries.set(e.path, e);
    }
    this.link(entry, true);
    this.touch();
    for (const { e, old } of moved) {
      this.vaultEvents.trigger("rename", e, old);
      // Its links can have changed with it.
      if (e instanceof TFile) this.refresh(e);
    }
  }

  /** The entry and everything below it, a folder before its children. */
  private below(entry: TAbstractFile): TAbstractFile[] {
    return entry instanceof TFolder
      ? [entry, ...entry.children.flatMap((child) => this.below(child))]
      : [entry];
  }

  /** The core does not report a folder that went with its files: an empty one is looked up. */
  private async prune(folder: TFolder | null, epoch: number): Promise<void> {
    while (folder && !folder.isRoot() && folder.children.length === 0) {
      const path = joinPath(this.vault ?? "", folder.path);
      if (await backend.isDir(path).catch(() => true)) return;
      if (epoch !== this.epoch || folder.children.length > 0) return;
      const parent: TFolder | null = folder.parent;
      this.remove(folder.path);
      folder = parent;
    }
  }
}

/**
 * `text` with the keys `fn` added, changed or removed in its front matter, edited one by one: the
 * other keys, their order and the body stay as they are. Throws, with nothing to write, when `fn`
 * does, when the front matter is no valid mapping or when a key cannot be edited safely.
 */
function changeFrontMatter(
  text: string,
  fn: (frontmatter: Record<string, unknown>) => void,
): string {
  const { data: before, error } = splitFrontmatter(text);
  if (error !== null) throw new Error(error);
  // Parsed again: `fn` may change nested values in place.
  const after = splitFrontmatter(text).data;
  fn(after);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let next = text;
  for (const key of Object.keys(before))
    if (after[key] === undefined) next = editFrontmatter(next, { kind: "remove", key });
  for (const [key, value] of Object.entries(after))
    if (value !== undefined && !(Object.hasOwn(before, key) && same(before[key], value)))
      next = editFrontmatter(next, { kind: "set", key, value });
  // A removal can damage what is left (the last key of a block, an alias): such a text is not kept.
  const written = splitFrontmatter(next);
  const keys = new Set([...Object.keys(after), ...Object.keys(written.data)]);
  if (written.error !== null || [...keys].some((k) => !same(written.data[k], after[k])))
    throw new Error("The front matter cannot be changed without damaging it");
  return next;
}

function textOf(data: unknown): string {
  if (typeof data !== "string") throw new Error("The text of a note must be a string");
  return data;
}
