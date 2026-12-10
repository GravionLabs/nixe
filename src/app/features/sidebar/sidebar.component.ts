import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  output,
  signal,
  viewChild,
} from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxInput, HxMenu, HxTooltip } from "@gravionlabs/helix-ui";

import { isIos } from "../../core/appearance/appearance-core";
import { DocumentService } from "../../core/file/document.service";
import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import { MindMapService } from "../../core/mind-map/mind-map.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { INSERT_NOTE_REFERENCE } from "../../core/commands/terminal.commands";
import { scriptsSupported } from "../../core/scripts/scripts-platform";
import { ChangesService } from "../../core/git/changes.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { GitService } from "../../core/git/git.service";
import { SettingsService } from "../../core/settings/settings.service";
import {
  basename,
  isBasePath,
  isEpubPath,
  isPdfPath,
  isReaderPath,
} from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import type { FocusKey } from "../../core/workspace/tree-nav";
import {
  focusTarget,
  parentIndex,
  rangeBetween,
  typeAheadMatch,
} from "../../core/workspace/tree-nav";
import { topLevelPaths } from "../../core/workspace/file-ops";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import type { TreeSort } from "../../core/workspace/tree-model";
import { TREE_SORTS, TREE_SORT_LABELS, conflictPaths } from "../../core/workspace/tree-model";
import { NO_DECORATION, decorate, highlightParts } from "../../core/workspace/tree-filter";
import type { TreeNode } from "../../core/workspace/workspace.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** How long the row of a revealed note flashes. */
export const FLASH_MS = 2000;

/** The context menu: what it acts on (`null`: the empty area, i.e. the root). */
export interface MenuState {
  node: TreeNode | null;
}

@Component({
  selector: "app-sidebar",
  templateUrl: "./sidebar.component.html",
  styleUrl: "./sidebar.component.css",
  imports: [HxMenu, HxTooltip, HxButton, HxInput],
})
export class SidebarComponent {
  protected readonly workspace = inject(WorkspaceService);
  protected readonly doc = inject(DocumentService);
  protected readonly changes = inject(ChangesService);
  protected readonly shortcuts = inject(ShortcutService);
  private readonly git = inject(GitService);
  private readonly settings = inject(SettingsService);
  private readonly ops = inject(VaultOpsService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly tabs = inject(TabsService);
  private readonly bookmarks = inject(BookmarksService);
  private readonly mindMaps = inject(MindMapService);
  private readonly terminal = inject(TerminalService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly folderRoles = inject(FolderRolesService);
  private readonly newLink = inject(NewLinkService);
  readonly failed = output<string>();
  /** A deletion that left something behind the user should know about. */
  readonly warned = output<string>();

  /** The rows of the tree: all of it, or with a filter the matches and their folders (#248). */
  protected readonly rows = computed(() =>
    this.workspace.treeFilter() === "" ? this.workspace.visible() : this.workspace.filteredRows(),
  );
  /** The Git status of the notes and the folders that hold changed notes; empty when the setting is off. */
  protected readonly decoration = computed(() => {
    const status = this.git.status();
    const root = this.workspace.vaultRoot();
    return this.settings.treeGitStatus() && status && root
      ? decorate(status.changes, root)
      : NO_DECORATION;
  });
  /** The row that flashes after "Reveal the active note". */
  protected readonly flashed = signal<string | null>(null);
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly highlightParts = highlightParts;

  /** Files of a sync conflict: the copies and the originals next to them. */
  protected readonly conflicted = computed(() =>
    conflictPaths(this.rows().flatMap((n) => (n.filePath ? [n.filePath] : []))),
  );
  protected readonly sortOptions = TREE_SORTS.map((value) => ({
    value,
    label: TREE_SORT_LABELS[value],
  }));
  protected readonly menu = signal<MenuState | null>(null);
  private readonly contextMenu = viewChild<HxMenu>("contextMenu");
  private readonly sortPopup = viewChild<HxMenu>("sortPopup");
  /** The sort orders as menu entries; the current one is marked. */
  protected readonly sortItems = computed<HxMenuItem[]>(() =>
    this.sortOptions.map((option) => ({
      label: `${this.workspace.sort() === option.value ? "✓ " : ""}${option.label}`,
      command: () => void this.chooseSort(option.value),
    })),
  );
  /** The entries of the context menu for the node it was opened on. */
  protected readonly menuItems = computed<HxMenuItem[]>(() => {
    const node = this.menu()?.node ?? null;
    return [
      {
        label: $localize`:@@sidebar.menu.newNote:New note`,
        badge: this.shortcuts.display("new-note"),
        command: () => void this.newNote(node),
      },
      {
        label: $localize`:@@sidebar.menu.newFolder:New folder`,
        badge: this.shortcuts.display("new-folder"),
        command: () => void this.newFolder(node),
      },
      ...(!node || node.dirPath
        ? [
            {
              label: $localize`:@@sidebar.menu.newBase:New base`,
              command: () => void this.newBase(node),
            },
            ...(node?.dirPath && this.inVault(node.dirPath)
              ? [
                  {
                    label: $localize`:@@sidebar.menu.newBaseOfFolder:New base of this folder`,
                    command: () => void this.newBase(node, true),
                  },
                ]
              : []),
          ]
        : []),
      ...(node?.dirPath ? this.linkItems(node.dirPath) : []),
      ...(node?.filePath
        ? [{ label: this.bookmarkLabel(node), command: () => this.bookmark(node) }]
        : []),
      ...(node?.filePath ? this.mindMapItems(node.filePath) : []),
      ...(node?.filePath ? this.terminalItems(node.filePath) : []),
      ...(node?.dirPath ? this.roleItems(node) : []),
      ...(node && this.isExtraRoot(node)
        ? [
            {
              label: $localize`:@@sidebar.menu.renameRoot:Rename root`,
              command: () => this.beginRenameRoot(node.dirPath),
            },
            {
              label: $localize`:@@sidebar.menu.removeFolder:Remove folder from workspace`,
              command: () =>
                void this.attempt(() => this.workspaces.removeFolder(node.dirPath ?? "")),
            },
          ]
        : []),
      ...(!isIos() && (!node || this.isExtraRoot(node))
        ? [
            {
              label: $localize`:@@sidebar.menu.addFolder:Add folder to workspace…`,
              command: () => void this.attempt(() => this.workspaces.addFolderWithDialog()),
            },
          ]
        : []),
      ...(node
        ? [
            {
              label: $localize`:@@sidebar.menu.rename:Rename`,
              command: () => this.beginRename(node),
            },
            {
              label: $localize`:@@sidebar.menu.delete:Delete`,
              command: () => void this.trashSelection(node),
            },
          ]
        : []),
      { label: this.revealLabel, command: () => void this.reveal(node) },
      {
        label: `${this.settings.treeShowAll() ? "✓ " : ""}${$localize`:@@sidebar.menu.showAll:Show all files`}`,
        command: () => void this.attempt(() => this.workspace.toggleShowAll()),
      },
    ];
  });
  /** Whether the filter field was asked for with the button; not stored, so it starts hidden. */
  protected readonly filterOpen = signal(false);
  private readonly filterInput = viewChild<ElementRef<HTMLInputElement>>("filterInput");
  private focusFilterOnShow = false;
  /** Path of the entry whose name is being edited. */
  protected readonly renaming = signal<string | null>(null);
  private readonly rootInput = viewChild<ElementRef<HTMLInputElement>>("rootInput");
  private readonly renameInput = viewChild<ElementRef<HTMLInputElement>>("renameInput");
  private renameDone = false;
  /** Paths of the selected rows; the click, Ctrl/Cmd, Shift and Space keys change it. */
  protected readonly selection = signal<ReadonlySet<string>>(new Set());
  /** The row with the focus, the one tab stop of the tree (roving tabindex). */
  protected readonly focused = signal<string | null>(null);
  /** The folder under the pointer while dragging. */
  protected readonly dropTarget = signal<string | null>(null);
  private anchor: string | null = null;
  private dragPaths: string[] = [];
  private typed = "";
  private typedAt = 0;
  protected readonly tabStop = computed(() => {
    const rows = this.rows();
    const focused = this.focused();
    return rows.some((n) => this.path(n) === focused)
      ? focused
      : rows.length
        ? this.path(rows[0])
        : null;
  });
  protected readonly basename = basename;
  protected readonly revealLabel = /Mac/u.test(navigator.userAgent)
    ? $localize`:@@sidebar.menu.revealFinder:Reveal in Finder`
    : /Win/u.test(navigator.userAgent)
      ? $localize`:@@sidebar.menu.revealExplorer:Show in Explorer`
      : $localize`:@@sidebar.menu.revealFiles:Show in file manager`;

  constructor() {
    // Reveal the active note: once the expanded folders are rendered, scroll its row into view.
    effect(() => {
      if (this.workspace.revealRequest() === 0) return;
      setTimeout(() => {
        const row = this.host.nativeElement.querySelector<HTMLElement>(".row.nixe-active-row");
        row?.scrollIntoView?.({ block: "nearest" });
        if (!row?.dataset["path"]) return;
        // Only a request (button or command) flashes the row; the reveal on a tab switch stays quiet.
        this.flashed.set(row.dataset["path"]);
        clearTimeout(this.flashTimer);
        this.flashTimer = setTimeout(() => this.flashed.set(null), FLASH_MS);
      });
    });
    effect(() => {
      const input = this.filterInput()?.nativeElement;
      if (!input || !this.focusFilterOnShow) return;
      this.focusFilterOnShow = false;
      input.focus();
    });
    effect(() => {
      const input = this.rootInput()?.nativeElement;
      input?.focus();
      input?.select();
    });
    effect(() => {
      const input = this.renameInput()?.nativeElement;
      if (!input) return;
      input.focus();
      const dot = input.value.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
    });
  }

  /** The field shows after a click on the magnifier and stays while a filter text is set. */
  protected readonly filterShown = computed(
    () => this.filterOpen() || this.workspace.treeFilter() !== "",
  );

  /** Shows the filter field and focuses it, or hides it and clears the filter. */
  protected toggleFilter(): void {
    if (this.filterShown()) {
      this.closeFilter();
      return;
    }
    this.focusFilterOnShow = true;
    this.filterOpen.set(true);
  }

  private closeFilter(): void {
    this.filterOpen.set(false);
    this.setFilter("");
  }

  protected setFilter(text: string): void {
    void this.attempt(() => this.workspace.setTreeFilter(text));
  }

  /** Escape clears the filter, hides the field and returns the focus to the tree; the arrow down goes to the first row. */
  protected onFilterKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.closeFilter();
      // The unfiltered rows are rendered after this change detection: focus the row then.
      afterNextRender(
        () => {
          const focused = this.rows().findIndex((n) => this.path(n) === this.focused());
          this.focusRow(Math.max(focused, 0));
        },
        { injector: this.injector },
      );
    } else if (event.key === "ArrowDown" && this.rows().length > 0) {
      event.preventDefault();
      this.focusRow(0);
    }
  }

  protected gitTitle(letter: string): string {
    return letter === "M"
      ? $localize`:@@sidebar.git.modified:Modified`
      : letter === "A"
        ? $localize`:@@sidebar.git.added:Added`
        : $localize`:@@sidebar.git.untracked:Untracked`;
  }

  /** A folder shows as open while a filter shows its matches. */
  protected isOpen(node: TreeNode): boolean {
    return this.workspace.treeFilter() !== "" || node.expanded();
  }

  protected openSortMenu(event: MouseEvent): void {
    this.sortPopup()?.toggle(event);
  }

  protected chooseSort(sort: TreeSort): Promise<void> {
    return this.attempt(() => this.workspace.setSort(sort));
  }

  protected path(node: TreeNode): string {
    return (node.filePath ?? node.dirPath) as string;
  }

  protected rowTabindex(node: TreeNode): number {
    return this.path(node) === this.tabStop() ? 0 : -1;
  }

  protected async select(node: TreeNode, event?: MouseEvent): Promise<void> {
    const path = this.path(node);
    this.focused.set(path);
    if (event && (event.metaKey || event.ctrlKey)) {
      this.toggleSelected(path);
      return;
    }
    if (event?.shiftKey && this.anchor !== null) {
      this.selectRange(this.anchor, path);
      return;
    }
    this.selection.set(new Set([path]));
    this.anchor = path;
    try {
      if (node.filePath && isEpubPath(node.filePath)) {
        await this.tabs.openEpub(node.filePath);
      } else if (node.filePath && isPdfPath(node.filePath)) {
        await this.tabs.openPdf(node.filePath);
      } else if (node.filePath && isBasePath(node.filePath)) {
        this.tabs.openBase(node.filePath);
      } else if (node.filePath) {
        if (event?.altKey) await this.tabs.openInNewTab(node.filePath);
        else await this.tabs.openPreview(node.filePath);
        if (node.dirPath && !node.expanded()) await this.workspace.toggle(node, true);
      } else {
        await this.workspace.toggle(node);
      }
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  /** A double click on a note keeps it in a tab of its own. */
  protected async pin(node: TreeNode, event: MouseEvent): Promise<void> {
    if (!node.filePath || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    // A book, a PDF or a base has no preview tab: the click that opened it has done it already.
    if (isReaderPath(node.filePath) || isBasePath(node.filePath)) return;
    try {
      await this.tabs.openPinned(node.filePath);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  private toggleSelected(path: string): void {
    const next = new Set(this.selection());
    if (!next.delete(path)) next.add(path);
    this.selection.set(next);
    this.anchor = path;
  }

  private selectRange(from: string, to: string): void {
    const paths = this.rows().map((n) => this.path(n));
    const [a, b] = [paths.indexOf(from), paths.indexOf(to)];
    if (a < 0 || b < 0) return;
    this.selection.set(new Set(rangeBetween(a, b).map((i) => paths[i])));
  }

  private focusRow(index: number): void {
    const node = this.rows()[index];
    if (!node) return;
    const path = this.path(node);
    this.focused.set(path);
    const row = [...this.host.nativeElement.querySelectorAll<HTMLElement>(".row")].find(
      (r) => r.dataset["path"] === path,
    );
    row?.focus();
    row?.scrollIntoView?.({ block: "nearest" });
  }

  /** Keyboard handling of one row, after the WAI-ARIA tree pattern. */
  protected onKeydown(node: TreeNode, event: KeyboardEvent): void {
    const path = this.path(node);
    if (this.renaming() === path) return;
    const rows = this.rows();
    const index = rows.indexOf(node);
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End": {
        event.preventDefault();
        const target = focusTarget(rows.length, index, event.key as FocusKey);
        if (event.shiftKey && target >= 0) {
          this.anchor ??= path;
          this.selectRange(this.anchor, this.path(rows[target]));
        }
        this.focusRow(target);
        return;
      }
      case "ArrowRight":
        event.preventDefault();
        if (!node.dirPath) return;
        if (!node.expanded()) void this.attempt(() => this.workspace.toggle(node, true));
        else if (rows[index + 1]?.depth > node.depth) this.focusRow(index + 1);
        return;
      case "ArrowLeft": {
        event.preventDefault();
        if (node.dirPath && node.expanded())
          void this.attempt(() => this.workspace.toggle(node, false));
        else
          this.focusRow(
            parentIndex(
              rows.map((n) => n.depth),
              index,
            ),
          );
        return;
      }
      case "Enter":
        event.preventDefault();
        void this.select(node);
        return;
      case " ":
        event.preventDefault();
        this.toggleSelected(path);
        return;
      case "F2":
        this.beginRename(node);
        return;
      case "Delete":
        event.preventDefault();
        void this.trashSelection(node);
        return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      this.typed = now - this.typedAt > 700 ? event.key : this.typed + event.key;
      this.typedAt = now;
      const hit = typeAheadMatch(
        rows.map((n) => n.name),
        index,
        this.typed,
      );
      if (hit >= 0) this.focusRow(hit);
    }
  }

  /** The paths an action on `node` covers: the selection when `node` is part of it, else `node`. */
  private actionPaths(node: TreeNode): string[] {
    const path = this.path(node);
    const selected = this.selection();
    return selected.has(path)
      ? this.rows()
          .map((n) => this.path(n))
          .filter((p) => selected.has(p))
      : [path];
  }

  private trashSelection(node: TreeNode): Promise<void> {
    return this.attempt(async () => {
      for (const path of topLevelPaths(this.actionPaths(node))) {
        const warning = await this.ops.trash(path);
        if (warning) this.warned.emit(warning);
      }
      this.selection.set(new Set());
    });
  }

  protected dragStart(event: DragEvent, node: TreeNode): void {
    const path = this.path(node);
    if (!this.selection().has(path)) {
      this.selection.set(new Set([path]));
      this.anchor = path;
    }
    this.dragPaths = this.actionPaths(node);
    event.dataTransfer?.setData("text/plain", this.dragPaths.join("\n"));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  }

  protected dragEnd(): void {
    this.dragPaths = [];
    this.dropTarget.set(null);
  }

  /** Only a folder, or the empty area (the root), takes a drop. */
  protected dragOver(event: DragEvent, node: TreeNode | null): void {
    event.stopPropagation();
    if (this.dragPaths.length === 0 || (node && !node.dirPath)) {
      this.dropTarget.set(null);
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    this.dropTarget.set(node ? node.dirPath : this.workspace.root());
  }

  protected drop(event: DragEvent, node: TreeNode | null): Promise<void> {
    event.stopPropagation();
    const dir = node ? node.dirPath : this.workspace.root();
    const paths = this.dragPaths;
    this.dragPaths = [];
    this.dropTarget.set(null);
    if (!dir || paths.length === 0) return Promise.resolve();
    event.preventDefault();
    return this.attempt(async () => {
      const moved = await this.ops.move(paths, dir);
      if (moved.length > 0) this.selection.set(new Set(moved));
    });
  }

  protected async toggle(node: TreeNode, event: Event): Promise<void> {
    event.stopPropagation();
    await this.workspace.toggle(node);
  }

  protected openMenu(event: MouseEvent, node: TreeNode | null): void {
    event.preventDefault();
    event.stopPropagation();
    this.menu.set({ node });
    this.contextMenu()?.showAt(
      { x: event.clientX, y: event.clientY },
      event.currentTarget as Element | null,
    );
  }

  /** The folder a new entry goes to: the folder itself, the folder of a file, else the tree root. */
  private targetDir(node: TreeNode | null): string | null {
    if (!node) return this.workspace.root();
    if (node.dirPath) return node.dirPath;
    const file = node.filePath as string;
    return file.slice(0, file.lastIndexOf("/"));
  }

  private async attempt(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected reload(): Promise<void> {
    return this.attempt(() => this.workspace.reloadTree());
  }

  protected newNote(node: TreeNode | null = null): Promise<void> {
    return this.attempt(async () => {
      const dir = this.targetDir(node);
      if (!dir) return;
      if (node?.dirPath) await this.workspace.toggle(node, true);
      const path = await this.ops.createNote(dir);
      this.startRenaming(path);
    });
  }

  /** A new base in the folder of the menu (the root without one), opened in its tab (#669). */
  protected newBase(node: TreeNode | null = null, ofFolder = false): Promise<void> {
    return this.attempt(async () => {
      const dir = this.targetDir(node);
      if (!dir) return;
      if (node?.dirPath) await this.workspace.toggle(node, true);
      this.tabs.openNewBase(
        await (ofFolder ? this.ops.createFolderBase(dir) : this.ops.createBase(dir)),
      );
    });
  }

  /** Whether `dir` is a folder below the vault root, the only place a folder filter fits (#1020). */
  private inVault(dir: string): boolean {
    const vault = this.workspace.vaultRoot();
    return !!vault && dir.startsWith(`${vault}/`);
  }

  protected newFolder(node: TreeNode | null = null): Promise<void> {
    return this.attempt(async () => {
      const dir = this.targetDir(node);
      if (!dir) return;
      if (node?.dirPath) await this.workspace.toggle(node, true);
      this.startRenaming(await this.ops.createFolder(dir));
    });
  }

  /** Whether `node` is a further root of the workspace (#497): its name is the link prefix. */
  protected isExtraRoot(node: TreeNode): boolean {
    return node.depth === 0 && node.dirPath !== null && this.workspace.extraRoots().includes(node);
  }

  /** The label of the first root: its name in the workspace, else the folder name. */
  protected readonly rootLabel = computed(() => {
    const root = this.workspace.vaultRoot();
    return root ? this.workspaces.rootName(root) : this.workspace.rootName();
  });
  /** Path of the root whose link name is being edited (#497); null when none. */
  protected readonly renamingRoot = signal<string | null>(null);

  /** Starts editing the link name of the root at `path`; only inside a workspace. */
  protected beginRenameRoot(path: string | null): void {
    if (path && this.workspaces.current()) {
      this.renameDone = false;
      this.renamingRoot.set(path);
    }
  }

  protected async commitRenameRoot(path: string, input: HTMLInputElement): Promise<void> {
    if (this.renameDone) return;
    this.renameDone = true;
    this.renamingRoot.set(null);
    if (input.value.trim() === this.workspaces.rootName(path)) return;
    await this.attempt(() => this.workspaces.renameRoot(path, input.value));
  }

  protected cancelRenameRoot(): void {
    this.renameDone = true;
    this.renamingRoot.set(null);
  }

  protected beginRename(node: TreeNode): void {
    this.startRenaming(this.path(node));
  }

  private startRenaming(path: string): void {
    this.renameDone = false;
    this.renaming.set(path);
  }

  protected async commitRename(node: TreeNode, input: HTMLInputElement): Promise<void> {
    if (this.renameDone) return;
    this.renameDone = true;
    const path = this.path(node);
    this.renaming.set(null);
    if (input.value.trim() === basename(path)) return;
    await this.attempt(() => this.ops.rename(path, input.value));
  }

  protected cancelRename(): void {
    this.renameDone = true;
    this.renaming.set(null);
  }

  /** "New link here" for the links folder and its sub folders. */
  private linkItems(dir: string): HxMenuItem[] {
    return this.newLink.folderOf(dir) === null
      ? []
      : [
          {
            label: $localize`:@@sidebar.menu.newLink:New link here`,
            command: () => this.newLink.openFolder(dir),
          },
        ];
  }

  /** The context menu entry that draws the mind map of the note `file`; desktop only. */
  private mindMapItems(file: string): HxMenuItem[] {
    if (!scriptsSupported() || this.mindMaps.startOfNote(file) === null) return [];
    return [
      {
        label: $localize`:@@sidebar.menu.mindMap:Create mind map`,
        command: () => void this.attempt(async () => this.mindMaps.openNote(file)),
      },
    ];
  }

  /** The entry that writes the reference of the vault file `file` into the terminal (#1362). */
  private terminalItems(file: string): HxMenuItem[] {
    if (!this.terminal.canReference(file)) return [];
    return [
      {
        label: $localize`:@@sidebar.menu.referenceInTerminal:Reference in terminal`,
        badge: this.shortcuts.display(INSERT_NOTE_REFERENCE),
        command: () => void this.terminal.insertReference(file),
      },
    ];
  }

  /** The context menu entries for the folder role of `node`. */
  private roleItems(node: TreeNode): HxMenuItem[] {
    const dir = node.dirPath as string;
    const role = this.folderRoles.roleOf(dir);
    return [
      {
        label: $localize`:@@sidebar.menu.setRole:Set folder role…`,
        command: () => this.folderRoles.openDialog(dir),
      },
      ...(role
        ? [
            {
              label: $localize`:@@sidebar.menu.removeRole:Remove folder role`,
              command: () => {
                const rel = this.folderRoles.relative(dir);
                if (rel !== null) void this.attempt(() => this.folderRoles.remove(rel));
              },
            },
          ]
        : []),
    ];
  }

  /** The tooltip of the role mark of a folder row; null without a role. */
  protected roleTitle(node: TreeNode): string | null {
    const role = node.dirPath ? this.folderRoles.roleOf(node.dirPath) : null;
    return role ? this.folderRoles.tooltip(role) : null;
  }

  /** The label of the bookmark entry for the note of the menu. */
  protected bookmarkLabel(node: TreeNode): string {
    const rel = this.bookmarks.relative(node.filePath);
    return rel !== null &&
      this.bookmarks
        .items()
        .some(
          (b) =>
            b.type === "file" &&
            (b as { path?: string }).path === rel &&
            !(b as { subpath?: string }).subpath,
        )
      ? $localize`:@@sidebar.menu.removeBookmark:Remove bookmark`
      : $localize`:@@sidebar.menu.bookmark:Bookmark`;
  }

  protected bookmark(node: TreeNode): void {
    if (node.filePath) this.bookmarks.toggleNote(node.filePath);
  }

  protected reveal(node: TreeNode | null): Promise<void> {
    const path = node ? this.path(node) : this.workspace.root();
    return path ? this.attempt(() => this.ops.reveal(path)) : Promise.resolve();
  }
}
