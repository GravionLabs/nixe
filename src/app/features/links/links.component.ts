import { NgTemplateOutlet } from "@angular/common";
import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import type { HxColumn, HxMenuItem } from "@gravionlabs/helix-ui";
import {
  HxBadge,
  HxButton,
  HxDataTable,
  HxInput,
  HxKbd,
  HxMenu,
  HxSelect,
  HxSelectButton,
  HxTableBody,
  HxTooltip,
} from "@gravionlabs/helix-ui";
import { isUrl } from "../../core/capture/capture-core";
import { openUrl } from "@tauri-apps/plugin-opener";

import { listen } from "@tauri-apps/api/event";
import type { BaseResult, LinkArchiveChanged, NoteFormats } from "../../core/file/backend";
import { LINK_ARCHIVE_EVENT } from "../../core/file/backend";
import { backend } from "../../core/file/backend";
import { NoteEditService } from "../../core/file/note-edit.service";
import { IndexService } from "../../core/index/index.service";
import { SearchService } from "../../core/index/search.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { joinPath } from "../../core/markdown/paths";
import { clampTocWidth } from "../../core/panel/panel-width";
import { SettingsService } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { coverImage } from "../bases/cover-image";
import { PanelResizerComponent } from "../panel-resizer/panel-resizer.component";
import { CollectionActionsService } from "./collection-actions.service";
import { colorOf, swatch, type CollectionColor } from "./collection-colors";
import { LinkActionsService } from "./link-actions.service";
import { pasteKeys } from "./link-paste-hint";
import { LinkPasteService } from "./link-paste.service";
import {
  archiveBadges,
  withStates,
  withoutStoredDone,
  coverSource,
  imageFilePath,
  faviconAddress,
  linkHost,
  savedDate,
  screenshotPath,
  type ArchiveBadge,
} from "./link-card";
import {
  collectionRows,
  dashboardOf,
  filterLinks,
  linkItems,
  openRows,
  rangeOf,
  sortLinks,
  tagRows,
  type LinkItem,
  type LinkStatus,
} from "./link-list";
import { TagInput } from "./tag-input";
import { CollectionMoveDialogComponent } from "./collection-move-dialog.component";
import { COLLECTION_RULES, LinkDrag } from "./link-drag";
import { linkMenu, moveAllMenu } from "./link-menu";
import base from "./links-base.json";
import { LinksDashboardComponent } from "./links-dashboard.component";
import { LinksNavigationComponent } from "./links-navigation.component";
import { LinksViewService } from "./links-view.service";
import { SelectedRowDirective } from "./selected-row.directive";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { noAddress } from "./link-action-texts";
import { linksTexts } from "./links-texts";

/** The base that lists the link notes. */
const SOURCE = JSON.stringify(base);

/** The time in ms a click on a title waits for a double click. */
const OPEN_DELAY = 250;

/** The elements that keep their keys and pastes; the view leaves them alone. */
const FOCUS_OWNERS = [
  "input",
  "textarea",
  "select",
  "button",
  "a",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  "[role=dialog]",
  "[role=menu]",
  "[role=menuitem]",
  "[role=textbox]",
  "[role=combobox]",
].join(", ");

/** A status that was set here and that the shown result does not hold yet. */
interface Marked {
  status: LinkStatus;
  /** The writes that are under way. */
  pending: number;
}

/**
 * The Links tab: a navigation column and the page it chooses. The Links page shows the `type: link`
 * notes of the vault as cards or a table; the core answers the list from the index, like a base.
 */
@Component({
  selector: "app-links",
  imports: [
    CollectionMoveDialogComponent,
    HxBadge,
    HxButton,
    HxDataTable,
    HxInput,
    HxKbd,
    HxMenu,
    HxSelect,
    HxSelectButton,
    HxTableBody,
    HxTooltip,
    LinksDashboardComponent,
    LinksNavigationComponent,
    NgTemplateOutlet,
    PanelResizerComponent,
    SelectedRowDirective,
  ],
  templateUrl: "./links.component.html",
  styleUrl: "./links.component.css",
  host: {
    "[class.dragging]": "drag.dragged() !== null || collectionDrag.dragged() !== null",
    "(document:paste)": "onPaste($event)",
    "(document:keydown)": "onKey($event)",
  },
})
export class LinksComponent {
  protected readonly view = inject(LinksViewService);
  protected readonly pasteKeys = pasteKeys();
  private readonly actions = inject(LinkActionsService);
  private readonly paster = inject(LinkPasteService);
  protected readonly collectionActions = inject(CollectionActionsService);
  /** A card or row on its way to a collection. */
  protected readonly drag = new LinkDrag(
    (path, collection) => void this.dropOn(path, collection),
    (path) => this.dragCount(path),
  );
  /** A collection on its way into another one. */
  protected readonly collectionDrag = new LinkDrag(
    (from, to) => void this.collectionActions.dropCollection(from, to),
    () => 1,
    COLLECTION_RULES,
  );
  private readonly index = inject(IndexService);
  private readonly notes = inject(NoteEditService);
  protected readonly newLink = inject(NewLinkService);
  protected readonly settings = inject(SettingsService);
  private readonly search = inject(SearchService);
  private readonly shell = inject(ShellService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);

  protected readonly statusOptions = [
    { value: "unread", label: $localize`:@@links.status.unread:Unread` },
    { value: "read", label: $localize`:@@links.status.read:Read` },
    { value: "all", label: $localize`:@@links.status.all:All` },
  ];
  protected readonly sortOptions = [
    { value: "saved", label: $localize`:@@links.sort.saved:Saved` },
    { value: "title", label: $localize`:@@links.sort.title:Title` },
    { value: "site", label: $localize`:@@links.sort.site:Site` },
  ];
  protected readonly layoutOptions = [
    { value: "cards", label: $localize`:@@links.layout.cards:Cards` },
    { value: "table", label: $localize`:@@links.layout.table:Table` },
  ];
  protected readonly columns: HxColumn[] = [
    { field: "title", header: $localize`:@@links.sort.title:Title` },
    { field: "site", header: $localize`:@@links.sort.site:Site` },
    { field: "tags", header: $localize`:@@links.column.tags:Tags` },
    { field: "saved", header: $localize`:@@links.sort.saved:Saved` },
    { field: "archive", header: $localize`:@@links.column.archive:Archive` },
    { field: "status", header: $localize`:@@links.column.status:Status` },
    { field: "actions", header: $localize`:@@links.column.actions:Actions` },
  ];

  /** The last answered list; null while loading and after a failure. */
  private readonly result = signal<BaseResult | null>(null);
  protected readonly error = signal<string | null>(null);
  /** By the path of the note. */
  private readonly marked = signal<ReadonlyMap<string, Marked>>(new Map());
  /** The addresses of the cover images that could not be loaded. */
  private readonly failed = signal<ReadonlySet<string>>(new Set());
  /** The notes with reader text. */
  private readonly readers = signal<ReadonlySet<string>>(new Set());
  /** The `done` formats an event reported (`note\0format`) and the index revision it came at. */
  private readonly doneByEvent = new Map<string, number>();
  /** The formats the archive queue knows, by the path of the note. */
  private readonly archiveStates = signal<ReadonlyMap<string, NoteFormats>>(new Map());

  /** The paths of the selected links in the order they were selected; the last one is the active link. */
  private readonly picked = signal<readonly string[]>([]);
  /** The link a range starts at: the last one selected without Shift. */
  private readonly anchor = signal<string | null>(null);
  /** The selected links that are shown, in the order of the selection. */
  protected readonly chosen = computed(() => {
    const shown = new Map(this.shown().map((link) => [link.path, link]));
    return this.picked().flatMap((path) => shown.get(path) ?? []);
  });
  /** The tag field of the bar above several selected links. */
  protected readonly bulkTags = new TagInput();
  /** The link the keys and the menu act on: the one selected last, as long as it is shown. */
  protected readonly selected = computed(() => this.chosen().at(-1) ?? null);
  /** Whether the link is one of the selected links. */
  protected isChosen(link: LinkItem): boolean {
    return this.chosen().some((chosen) => chosen.path === link.path);
  }
  private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The note whose title is edited in place, or null. */
  protected readonly editing = signal<string | null>(null);
  protected readonly editError = signal("");
  private readonly titleInput = viewChild<ElementRef<HTMLInputElement>>("titleInput");
  private editDone = false;
  /** A click on a title opens the note after this, unless a double click edits the title. */
  private openTimer: ReturnType<typeof setTimeout> | null = null;

  /** The selected card a plain press kept the selection on, until its click. */
  private pressed: string | null = null;

  /** The link the menu of a card or row was opened on. */
  private readonly menuPath = signal<string | null>(null);
  protected readonly menuItems = computed<HxMenuItem[]>(() => {
    const link = this.links()?.find((l) => l.path === this.menuPath());
    return link
      ? linkMenu(
          link,
          this.actions,
          (chosen) => this.toggle(chosen),
          this.linksFolder(),
          this.collections(),
        )
      : [];
  });

  /** "Move to collection" of the bar above several selected links. */
  protected readonly bulkMoveItems = computed<HxMenuItem[]>(() =>
    moveAllMenu(
      this.chosen(),
      (folder) => this.bulkMove(folder),
      this.linksFolder(),
      this.collections(),
    ),
  );

  private readonly linksFolder = this.newLink.linksFolder;
  /** The sub folders of the links folder. */
  private readonly folders = signal<readonly string[]>([]);

  /** Null while there is no answer. */
  protected readonly links = computed<LinkItem[] | null>(() => {
    const result = this.result();
    if (!result) return null;
    const marked = this.marked();
    return linkItems(result, this.linksFolder()).map((link) => {
      const change = marked.get(link.path);
      return change ? { ...link, status: change.status } : link;
    });
  });
  protected readonly collections = computed(() =>
    collectionRows(this.folders(), this.links() ?? [], this.collectionActions.colors()),
  );
  protected readonly openCollections = computed(() =>
    openRows(this.collections(), this.view.collapsed()),
  );
  protected readonly tags = computed(() => tagRows(this.links() ?? []));
  protected readonly dashboard = computed(() =>
    dashboardOf(this.links() ?? [], this.collections()),
  );
  /** The chosen collection and tag, as long as there is one of that name. */
  protected readonly collection = computed(() => {
    const chosen = this.view.collection();
    return this.collections().some((row) => row.path === chosen) ? chosen : null;
  });
  protected readonly tag = computed(() => {
    const chosen = this.view.tag()?.toLowerCase();
    return this.tags().find((row) => row.tag.toLowerCase() === chosen)?.tag ?? null;
  });
  /** The title of the page; on the Links page it names the filter. */
  protected readonly title = computed(() => {
    const page = this.view.page();
    if (page === "dashboard") return $localize`:@@links.nav.dashboard:Dashboard`;
    if (page === "pinned") return $localize`:@@links.nav.pinned:Pinned`;
    const collection = this.collection();
    if (collection !== null) {
      return $localize`:@@links.title.collection:Collection: ${collection}:name:`;
    }
    const tag = this.tag();
    return tag === null
      ? $localize`:@@links.nav.links:Links`
      : $localize`:@@links.title.tag:Tag: ${tag}:tag:`;
  });
  protected readonly pinned = computed(() => (this.links() ?? []).filter((link) => link.pinned));
  /** The links of the Links page or of the Pinned page. */
  protected readonly shown = computed(() => {
    const sort = { by: this.view.sortBy(), ascending: this.view.ascending() };
    if (this.view.page() === "pinned") return sortLinks(this.pinned(), sort);
    const status = this.view.status();
    const found = filterLinks(this.links() ?? [], {
      collection: this.collection(),
      tag: this.tag(),
      status: status === "all" ? null : status,
      search: this.view.search(),
    });
    return sortLinks(found, sort);
  });
  /** How many links of the shown collection, tag or search the status filter hides. */
  protected readonly hiddenCount = computed(() => {
    if (this.view.page() !== "links" || this.view.status() === "all") return 0;
    const all = filterLinks(this.links() ?? [], {
      collection: this.collection(),
      tag: this.tag(),
      status: null,
      search: this.view.search(),
    });
    return all.length - this.shown().length;
  });
  protected readonly hiddenStatus = computed(() =>
    this.view.status() === "unread" ? "read" : "unread",
  );
  /** Nothing but the status "Unread" hides links. */
  protected readonly onlyInbox = computed(
    () =>
      this.view.status() === "unread" &&
      this.collection() === null &&
      this.tag() === null &&
      !this.view.search().trim(),
  );

  /** The width of the view, which limits the navigation column; 0 until it is laid out. */
  protected readonly viewWidth = signal(0);
  protected readonly navWidth = computed(() =>
    clampTocWidth(this.settings.linksNavWidth(), this.viewWidth()),
  );

  private readonly key = computed(() =>
    [this.workspace.vaultRoot(), this.index.status().state, this.index.revision()].join("\n"),
  );
  /** Counts the queries: only the answer of the newest one is shown. */
  private request = 0;
  private folderRequest = 0;
  private root: string | null = null;

  constructor() {
    void this.bulkTags.load();
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    // jsdom has no observer.
    const resizes =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => this.viewWidth.set(host.clientWidth))
        : null;
    resizes?.observe(host);
    let unlisten: (() => void) | undefined;
    let destroyed = false;
    void (async () => {
      try {
        const stop = await listen<LinkArchiveChanged>(LINK_ARCHIVE_EVENT, (event) =>
          this.archiveChanged(event.payload),
        );
        if (destroyed) stop?.();
        else unlisten = stop;
      } catch {
        // Without events the cards show the state of the last read.
      }
    })();
    inject(DestroyRef).onDestroy(() => {
      destroyed = true;
      unlisten?.();
      this.request++;
      this.folderRequest++;
      resizes?.disconnect();
      this.clearOpen();
      this.drag.cancel();
      this.collectionDrag.cancel();
    });
    effect(() => {
      const path = this.selected()?.path;
      if (path === undefined) return;
      untracked(() => {
        const items = this.hostElement.querySelectorAll<HTMLElement>("[data-link-path]");
        [...items]
          .find((item) => item.dataset["linkPath"] === path)
          ?.scrollIntoView?.({ block: "nearest" });
      });
    });
    // A filter, a search or another page drops the links that are no longer shown.
    effect(() => {
      const shown = new Set(this.shown().map((link) => link.path));
      untracked(() => {
        const picked = this.picked();
        if (picked.some((path) => !shown.has(path))) {
          this.picked.set(picked.filter((path) => shown.has(path)));
        }
      });
    });
    effect(() => {
      const input = this.titleInput()?.nativeElement;
      if (!input) return;
      input.focus();
      input.select();
    });
    effect(() => {
      this.key();
      untracked(() => void this.refresh());
    });
    // A new list of files follows every change of the folders (`WorkspaceService.reloadTree`).
    effect(() => {
      const root = this.workspace.vaultRoot();
      const folder = this.linksFolder();
      this.workspace.vaultFiles();
      untracked(() => {
        void this.loadFolders(root, folder);
        // The colors follow a folder that is renamed, moved or deleted.
        void this.collectionActions.loadColors();
      });
    });
  }

  /** The queue made progress on a note: its badges follow, and the list when a copy is done. */
  private archiveChanged(change: LinkArchiveChanged): void {
    const root = this.workspace.vaultRoot();
    if (change.root !== this.root && change.root !== root) {
      // The event carries the canonical root; a vault opened through a symlink has another path.
      // The command canonicalizes too, so a read tells whether the event is of this vault.
      if (root !== null) void this.readArchiveStates(root);
      return;
    }
    for (const [format, f] of Object.entries(change.formats)) {
      if (f.state === "done")
        this.doneByEvent.set(`${change.note}\0${format}`, this.index.revision());
    }
    this.archiveStates.update((all) => withStates(all, change.note, change.formats));
    if (Object.values(change.formats).some((format) => format.state === "done")) {
      void this.refresh();
    }
  }

  /** A stored `done` shows only while an event of this session, not older than `revision`, says it. */
  private setStoredStates(states: Record<string, NoteFormats>, revision = -1): void {
    for (const [key, at] of this.doneByEvent) if (at < revision) this.doneByEvent.delete(key);
    this.archiveStates.set(
      withoutStoredDone(new Map(Object.entries(states)), (note, format) =>
        this.doneByEvent.has(`${note}\0${format}`),
      ),
    );
  }

  private async readArchiveStates(root: string): Promise<void> {
    try {
      const states = await backend.linkArchiveStates(root);
      if (root === this.workspace.vaultRoot()) this.setStoredStates(states);
    } catch {
      // The command log has the failure already; the cards keep the states they have.
    }
  }

  private async loadFolders(root: string | null, folder: string): Promise<void> {
    const request = ++this.folderRequest;
    let folders: string[] = [];
    try {
      if (root !== null) folders = await backend.listFolders(joinPath(root, folder));
    } catch {
      // The command log has the failure already; the folders of the links still show.
    }
    if (request === this.folderRequest) this.folders.set(folders);
  }

  /** The vault search reads the text of the notes, so also the reader text of the links. */
  protected searchNotes(query: string): void {
    this.search.openWith(query);
    this.shell.show("search");
  }

  private async refresh(): Promise<void> {
    const request = ++this.request;
    const root = this.workspace.vaultRoot();
    if (root !== this.root) {
      this.result.set(null);
      this.marked.set(new Map());
      this.root = root;
    }
    if (root === null) {
      this.result.set(null);
      this.error.set($localize`:@@links.error.noVault:Open a vault to see its links.`);
      return;
    }
    const state = this.index.status().state;
    if (state !== "ready") {
      this.result.set(null);
      this.error.set(state === "error" ? linksTexts.indexUnavailable() : null);
      return;
    }
    const revision = this.index.revision();
    try {
      const [result, readers, states] = await Promise.all([
        backend.baseQuery(SOURCE),
        // The command log has the failure already; the cards then have no reader badge.
        backend.linkReaderNotes().catch((): string[] => []),
        // Without the states the cards show the files that exist.
        backend.linkArchiveStates(root).catch((): Record<string, NoteFormats> => ({})),
      ]);
      if (request !== this.request) return;
      this.failed.set(new Set());
      this.readers.set(new Set(readers));
      this.setStoredStates(states, revision);
      this.result.set(result);
      // The result holds the stored values; those still being written stay as set.
      this.marked.update((marked) => new Map([...marked].filter(([, m]) => m.pending > 0)));
      this.error.set(null);
    } catch (err) {
      // The command log has the failure already (`loggedInvoke`).
      if (request !== this.request) return;
      this.result.set(null);
      this.error.set(commandErrorMessage(err));
    }
  }

  /**
   * Marks the link read or unread in the frontmatter of its note. The new status shows at once;
   * when it cannot be stored, the old one comes back with the reason.
   */
  protected async toggle(link: LinkItem): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root) return;
    const status: LinkStatus = link.status === "read" ? "unread" : "read";
    const before = this.marked().get(link.path);
    this.mark(link.path, { status, pending: (before?.pending ?? 0) + 1 });
    try {
      await this.notes.editProperty(joinPath(root, link.path), "status", () => status);
      const now = this.marked().get(link.path);
      if (now) this.mark(link.path, { ...now, pending: now.pending - 1 });
    } catch (err) {
      const now = this.marked().get(link.path);
      if (now && now.pending > 1) this.mark(link.path, { ...now, pending: now.pending - 1 });
      else this.mark(link.path, before && !before.pending ? before : null);
      const reason = commandErrorMessage(err);
      const message = linksTexts.markFailed(link.title, status, reason);
      console.error(message);
      this.tabs.notice.set(message);
    }
  }

  private mark(path: string, value: Marked | null): void {
    this.marked.update((marked) => {
      const next = new Map(marked);
      if (value) next.set(path, value);
      else next.delete(path);
      return next;
    });
  }

  /**
   * A click opens the note in a tab, at `anchor` when given; with Ctrl or Cmd it opens the page in
   * the system browser.
   */
  protected async open(
    link: LinkItem,
    event: MouseEvent | KeyboardEvent,
    anchor?: string,
  ): Promise<void> {
    const external = event.ctrlKey || event.metaKey;
    const root = this.workspace.vaultRoot();
    try {
      if (external) {
        if (link.url) await openUrl(link.url);
        else this.tabs.notice.set(noAddress(link.title));
      } else if (root) {
        const path = joinPath(root, link.path);
        const options = anchor ? { anchor } : {};
        if (this.settings.previewTabs()) await this.tabs.openPreview(path, options);
        else await this.tabs.openInNewTab(path, options);
      }
    } catch (err) {
      // Opening switches the tab, so this component may be gone: the notice goes to the app.
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  /**
   * A click on a title opens the note. It waits a moment so that the second click of a double click
   * can start the edit of the title instead; Ctrl or Cmd opens the page at once.
   */
  protected clickTitle(link: LinkItem, event: MouseEvent): void {
    this.clearOpen();
    // Shift+click selects a range.
    if (event.shiftKey) return;
    if (event.ctrlKey || event.metaKey) return void this.open(link, event);
    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      void this.open(link, event);
    }, OPEN_DELAY);
  }

  private clearOpen(): void {
    if (this.openTimer !== null) clearTimeout(this.openTimer);
    this.openTimer = null;
  }

  /** Edits the title of the link in place (F2 or a double click). */
  protected beginEdit(link: LinkItem): void {
    this.clearOpen();
    this.editDone = false;
    this.editError.set("");
    this.editing.set(link.path);
  }

  protected cancelEdit(): void {
    this.editDone = true;
    this.editError.set("");
    this.editing.set(null);
  }

  /** Leaving the field saves a title, like Enter; an empty one cancels. */
  protected blurEdit(link: LinkItem, input: HTMLInputElement): void {
    if (input.value.trim() === "") this.cancelEdit();
    else void this.commitEdit(link, input);
  }

  /** Saves the title like the dialog Edit link does; an empty title is refused in the field. */
  protected async commitEdit(link: LinkItem, input: HTMLInputElement): Promise<void> {
    if (this.editDone) return;
    const title = input.value.trim();
    if (title === "")
      return this.editError.set($localize`:@@links.dialog.titleRequired:A link needs a title.`);
    this.editDone = true;
    this.editing.set(null);
    this.editError.set("");
    if (title === link.title) return;
    await this.actions.rename(
      link,
      title,
      link.path.slice(0, Math.max(0, link.path.lastIndexOf("/"))),
    );
  }

  /** The `image` of the note, else the screenshot or the image file of its archive; null for neither. */
  protected cover(link: LinkItem): string | null {
    const root = this.workspace.vaultRoot();
    const path = screenshotPath(link) ?? imageFilePath(link);
    const screenshot = path === null ? null : coverImage({ type: "path", value: path }, root);
    return coverSource(coverImage(link.cover, root), screenshot, this.failed());
  }

  protected imageFailed(image: string): void {
    this.failed.update((failed) => new Set(failed).add(image));
  }

  /** Null once the favicon could not be loaded. */
  protected favicon(link: LinkItem): string | null {
    const address = faviconAddress(link);
    return address !== null && !this.view.missingFavicons().has(address) ? address : null;
  }

  protected badges(link: LinkItem): ArchiveBadge[] {
    return archiveBadges(link, this.readers().has(link.path), this.archiveStates().get(link.path));
  }

  protected readonly texts = linksTexts;

  protected async openFormat(
    link: LinkItem,
    badge: ArchiveBadge,
    event: MouseEvent,
  ): Promise<void> {
    // A copy that is not made has no file to open.
    if (badge.state !== "done") return;
    // The reader text is part of the note.
    if (badge.file === null) return this.open(link, event, "Archive");
    const root = this.workspace.vaultRoot();
    if (!root) return;
    try {
      await backend.openLinkArchive(root, link.path, badge.file);
    } catch (err) {
      this.tabs.notice.set(linksTexts.badgeOpenFailed(badge, link, commandErrorMessage(err)));
    }
  }

  protected openMenu(event: Event, link: LinkItem, menu: HxMenu): void {
    this.menuPath.set(link.path);
    menu.toggle(event);
  }

  /**
   * A pointer press on a card selects it; Ctrl/Cmd toggles it and Shift selects the range from the
   * anchor. A plain press on one of several selected cards keeps the selection, so that a drag
   * takes all of them; its release without a drag selects that card alone.
   */
  protected select(link: LinkItem, event?: MouseEvent): void {
    const plain = !event?.ctrlKey && !event?.metaKey && !event?.shiftKey;
    if (plain && this.chosen().length > 1 && this.isChosen(link)) {
      this.pressed = link.path;
      return;
    }
    this.pressed = null;
    this.pick(link.path, event);
  }

  /** The release after a press that kept several cards selected: without a drag, one card is left. */
  protected release(link: LinkItem): void {
    if (this.pressed === link.path && this.drag.dragged() === null) this.only(link.path);
    this.pressed = null;
  }

  /** The row of a click in the table. */
  protected selectRow(event: MouseEvent): void {
    const row = (event.target as Element).closest("tr");
    const path = row?.querySelector<HTMLElement>("[data-link-path]")?.dataset["linkPath"];
    if (path !== undefined) this.pick(path, event);
  }

  private pick(path: string, event?: MouseEvent): void {
    const target = event?.target instanceof Element ? event.target : null;
    const control = target?.closest("button, a, input") ?? null;
    const onTitle = control?.matches(".card-title, .note-link") ?? false;
    if (event?.ctrlKey || event?.metaKey) {
      // On a title (or another button) Ctrl/Cmd+click keeps its own action.
      if (control) return;
      const was = this.picked();
      if (was.includes(path)) this.picked.set(was.filter((p) => p !== path));
      else {
        this.picked.set([...was, path]);
        this.anchor.set(path);
      }
    } else if (event?.shiftKey) {
      if (control && !onTitle) return;
      this.extendTo(path);
    } else this.only(path);
  }

  private only(path: string): void {
    this.picked.set([path]);
    this.anchor.set(path);
  }

  /** Selects the range from the anchor to the link; the link is the one selected last. */
  private extendTo(path: string): void {
    const from = this.anchor() ?? this.selected()?.path ?? path;
    const range = rangeOf(this.shown(), from, path);
    this.picked.set([...range.filter((p) => p !== path), path]);
    this.anchor.set(range.includes(from) ? from : path);
  }

  /** Ctrl/Cmd+V with a URL saves it as a link in the chosen collection (on the Dashboard in the links folder); other text is ignored. */
  protected onPaste(event: ClipboardEvent): void {
    if (event.defaultPrevented || !this.inView(event.target)) return;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!isUrl(text)) return;
    event.preventDefault();
    void this.paster.paste(text, this.view.page() === "dashboard" ? null : this.collection());
  }

  /** Whether a key or paste is meant for the cards: no control, field or dialog has the focus and the focus is in the view or nowhere. */
  private inView(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return true;
    if (
      target !== document.body &&
      target !== document.documentElement &&
      !this.hostElement.contains(target)
    ) {
      return false;
    }
    return !target.closest(FOCUS_OWNERS);
  }

  /**
   * The arrow keys select a card or row (with Shift a range), Ctrl/Cmd+A all of them and Escape
   * goes back to one; R, P, M, E, C and O act like the entries of the menu, / focuses the search and
   * N opens New link; Enter opens the link selected last, Delete deletes the selected links (several
   * after one confirmation) and F2 edits its title.
   */
  protected onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.altKey) return;
    const page = this.view.page();
    if ((page !== "links" && page !== "pinned") || !this.inView(event.target)) return;
    const modified = event.ctrlKey || event.metaKey;
    if (event.key.toLowerCase() === "a" && modified && !event.shiftKey) {
      const list = this.shown();
      if (!list.length) return;
      event.preventDefault();
      const last = this.selected()?.path;
      this.picked.set([
        ...list.map((l) => l.path).filter((p) => p !== last),
        ...(last ? [last] : []),
      ]);
      return;
    }
    if (event.key === "Escape") {
      const last = this.selected();
      if (!last || this.chosen().length < 2) return;
      event.preventDefault();
      this.only(last.path);
      return;
    }
    const arrows: Record<string, number> = {
      ArrowLeft: -1,
      ArrowUp: -1,
      ArrowRight: 1,
      ArrowDown: 1,
    };
    if (event.key in arrows) {
      if (modified) return;
      const list = this.shown();
      if (!list.length) return;
      event.preventDefault();
      const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
      const step = (arrows[event.key] ?? 0) * (vertical ? this.gridColumns() : 1);
      const active = this.selected()?.path;
      const at = list.findIndex((link) => link.path === active);
      const next = at < 0 ? 0 : Math.min(list.length - 1, Math.max(0, at + step));
      const path = list[next]!.path;
      if (event.shiftKey) this.extendTo(path);
      else this.only(path);
      return;
    }
    if (event.key === "/" && !modified) {
      const search = this.hostElement.querySelector<HTMLInputElement>("input.search");
      if (!search) return;
      event.preventDefault();
      search.focus();
      return;
    }
    if (event.shiftKey || (modified && event.key !== "Enter")) return;
    if (event.key.toLowerCase() === "n") {
      event.preventDefault();
      this.newLink.openCollection(this.collection());
      return;
    }
    const link = this.selected();
    if (!link || this.editing() !== null) return;
    if (this.singleKey(event.key.toLowerCase(), link)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter") void this.open(link, event);
    else if (event.key === "Delete") {
      if (this.chosen().length > 1) void this.bulkDelete();
      else void this.actions.delete(link);
    } else if (event.key === "F2") this.beginEdit(link);
    else return;
    event.preventDefault();
  }

  /** R, P, M, E, C and O run the menu entry of the selected link; false for another key. */
  private singleKey(key: string, link: LinkItem): boolean {
    // Several selected links come with their own actions.
    if (!"rpmeco".includes(key) || key.length !== 1) return false;
    if (this.chosen().length > 1) return true;
    switch (key) {
      case "r":
        // On the Unread page the link leaves the list: the selection moves on, so an inbox is
        // worked through with R and the arrows.
        if (this.view.status() === "unread" && link.status !== "read") this.selectNeighbor(link);
        void this.toggle(link);
        break;
      case "p":
        void this.actions.setPinned(link, !link.pinned);
        break;
      case "m":
        this.actions.open("move", link.path);
        break;
      case "e":
        this.actions.open("edit", link.path);
        break;
      case "c":
        if (link.url) void this.actions.copyUrl(link);
        break;
      default:
        if (link.url) void this.actions.openOriginal(link);
    }
    return true;
  }

  /** The links of the bar actions fail for are the ones that stay selected. */
  private keepFailed(failed: string[]): void {
    if (failed.length) this.picked.set(failed);
  }

  protected async bulkStatus(status: LinkStatus): Promise<void> {
    this.keepFailed(await this.actions.setStatusOf(this.chosen(), status));
  }

  protected async bulkPin(pinned: boolean): Promise<void> {
    this.keepFailed(await this.actions.setPinnedOf(this.chosen(), pinned));
  }

  /** Adds the tags typed in the bar to every selected link. */
  protected async bulkAddTag(): Promise<void> {
    this.bulkTags.add();
    const tags = this.bulkTags.tags();
    this.bulkTags.tags.set([]);
    const failed = new Set<string>();
    for (const tag of tags) {
      for (const path of await this.actions.addTagTo(this.chosen(), tag)) failed.add(path);
    }
    this.keepFailed([...failed]);
  }

  /** Moves every selected link into `folder` (relative to the vault) as one operation. */
  protected async bulkMove(folder: string): Promise<void> {
    this.keepFailed(await this.actions.moveAll(this.chosen(), folder));
  }

  /** Deletes every selected link as one operation, after one confirmation. */
  protected async bulkDelete(): Promise<void> {
    this.keepFailed(await this.actions.deleteAll(this.chosen()));
  }

  /** The number of links a drag that starts on `path` takes: the selection when it is one of them. */
  private dragCount(path: string): number {
    const chosen = this.chosen();
    return chosen.length > 1 && chosen.some((link) => link.path === path) ? chosen.length : 1;
  }

  /**
   * A link dropped on a collection (`""`: the links folder). A drag that started on one of several
   * selected links moves all of them.
   */
  private async dropOn(path: string, collection: string): Promise<void> {
    if (this.dragCount(path) === 1) return this.collectionActions.drop(path, collection);
    const links = this.linksFolder();
    await this.bulkMove(collection ? `${links}/${collection}` : links);
  }

  /** Selects the link after `link` in the shown list, else the one before it. */
  private selectNeighbor(link: LinkItem): void {
    const list = this.shown();
    const at = list.findIndex((l) => l.path === link.path);
    const next = list[at + 1] ?? list[at - 1];
    if (next) this.only(next.path);
  }

  /** The cards in a row of the grid; 1 in the table. */
  private gridColumns(): number {
    if (this.view.layout() !== "cards") return 1;
    const cards = [...this.hostElement.querySelectorAll<HTMLElement>(".cards > .card")];
    const first = cards[0];
    if (!first) return 1;
    return Math.max(1, cards.filter((card) => card.offsetTop === first.offsetTop).length);
  }

  /** The color of the collection of a link; null for the default color. */
  protected colorOf(link: LinkItem): CollectionColor | null {
    return colorOf(this.collectionActions.colors(), link.collection);
  }

  protected readonly swatch = swatch;
  protected host = linkHost;
  protected date = savedDate;
}
