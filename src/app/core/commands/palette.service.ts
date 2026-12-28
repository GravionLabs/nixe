import { Injectable, computed, inject, signal } from "@angular/core";

import { isUrl } from "../capture/capture-core";
import { LinkPasteService } from "../links/link-paste.service";
import { NewLinkService } from "../links/new-link.service";
import { DocumentService } from "../file/document.service";
import { EditorService } from "../editor/editor.service";
import type { TagCount } from "../file/backend";
import { backend } from "../file/backend";
import { SearchService } from "../index/search.service";
import { ReaderTabsService } from "../links/reader-tabs.service";
import { isPdfPath, joinPath } from "../markdown/paths";
import { OutlineService } from "../outline/outline.service";
import { ShellService } from "../shell/shell.service";
import { SwitcherService } from "../switcher/switcher.service";
import { TabsService } from "../tabs/tabs.service";
import type { TemplateEntry } from "../templates/template.service";
import { TemplateService } from "../templates/template.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import {
  COMMAND_GROUPS,
  type CommandGroup,
  CommandRegistry,
  commandGroupLabel,
} from "./command-registry";
import type { PaletteChoice, PaletteItem } from "./palette-search";
import { filterBy, firstChoice, searchCommands, searchItems } from "./palette-search";

export type { PaletteChoice, PaletteItem };

/** What the input searches: notes and commands without a prefix (`notes`), the others after their prefix character. */
export type PaletteMode =
  | "notes"
  | "commands"
  | "headings"
  | "tags"
  | "templates"
  | "vaults"
  | "choices";

/** The prefix character of each mode; notes and the choices of a command have none. */
export const MODE_PREFIX: Readonly<Record<Exclude<PaletteMode, "notes" | "choices">, string>> = {
  commands: ">",
  headings: "@",
  tags: "#",
  templates: "/",
  vaults: "~",
};

/** The prefixes shown as hints in the empty input. */
export const PREFIX_HINTS: readonly { prefix: string; label: string }[] = [
  {
    prefix: ">",
    get label() {
      return $localize`:@@command.palette.hintCommands:commands`;
    },
  },
  {
    prefix: "@",
    get label() {
      return $localize`:@@command.palette.hintHeadings:headings`;
    },
  },
  {
    prefix: "#",
    get label() {
      return $localize`:@@command.palette.hintTags:tags`;
    },
  },
  {
    prefix: "/",
    get label() {
      return $localize`:@@command.palette.hintTemplates:templates`;
    },
  },
];

/** The mode and the search text of what is typed: the first character picks the mode. */
export function parseQuery(raw: string): { mode: PaletteMode; text: string } {
  for (const [mode, prefix] of Object.entries(MODE_PREFIX)) {
    if (raw.startsWith(prefix)) return { mode: mode as PaletteMode, text: raw.slice(1).trim() };
  }
  return { mode: "notes", text: raw };
}

const MAX_RECENT_USED = 20;

/** Moves `recent` entries to the front in their order, then the rest as they come. */
function recentFirst<T>(items: readonly T[], key: (item: T) => string, recent: readonly string[]) {
  const rank = new Map(recent.map((k, i) => [k, i]));
  return items
    .map((item, i) => ({ item, i, r: rank.get(key(item)) ?? Infinity }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}

/** The list follows the input this long after the last key. */
export const SEARCH_PAUSE_MS = 100;

/**
 * The one overlay: quick switcher, command palette, headings, tags, templates and recent vaults.
 * The text of the input picks the mode by its first character; deleting the prefix changes the
 * mode without closing the overlay.
 */
@Injectable({ providedIn: "root" })
export class PaletteService {
  private readonly registry = inject(CommandRegistry);
  private readonly switcher = inject(SwitcherService);
  private readonly outline = inject(OutlineService);
  private readonly templates = inject(TemplateService);
  private readonly recentVaults = inject(RecentPickerService);
  private readonly workspace = inject(WorkspaceService);
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);
  private readonly tabs = inject(TabsService);
  private readonly readers = inject(ReaderTabsService);
  private readonly ops = inject(VaultOpsService);
  private readonly search = inject(SearchService);
  private readonly shell = inject(ShellService);
  private readonly linkPaste = inject(LinkPasteService);
  private readonly newLink = inject(NewLinkService);

  readonly visible = signal(false);
  /** The text of the input, prefix included. */
  readonly query = signal("");
  /** The text the list is made of: `query` after the pause. */
  readonly searched = signal("");
  private pause: ReturnType<typeof setTimeout> | undefined;
  /** The mode that was loaded last; null before the first one of an opening. */
  private prepared: PaletteMode | null = null;
  /** The row chosen with the arrow keys; null for the first choice of the list. */
  private readonly picked = signal<number | null>(null);
  /** Bumped on open so that `when` conditions are evaluated again. */
  private readonly opened = signal(0);
  private readonly tagList = signal<TagCount[]>([]);
  private readonly templateList = signal<TemplateEntry[]>([]);
  /** Why a mode has nothing to list (no template folder, no editor), shown instead of the list. */
  readonly notice = signal<string | null>(null);
  /** Ids of the commands run from the palette, newest first. */
  private readonly usedCommands = signal<string[]>([]);
  /** Paths of the templates inserted from the palette, newest first. */
  private readonly usedTemplates = signal<string[]>([]);

  /** The second step of a command: its entries replace the modes until the palette closes. */
  private readonly choices = signal<readonly PaletteChoice[] | null>(null);
  /** What the choices are for, shown in the empty input; null for the general text. */
  readonly title = signal<string | null>(null);

  readonly mode = computed<PaletteMode>(() =>
    this.choices() ? "choices" : parseQuery(this.searched()).mode,
  );
  readonly text = computed(() =>
    this.choices() ? this.searched().trim() : parseQuery(this.searched()).text,
  );

  private readonly noteSearch = computed(() =>
    this.mode() === "notes" ? this.switcher.search(this.text()) : { matches: [], truncated: false },
  );
  /** True when more notes match than the list shows. */
  readonly truncated = computed(() => this.noteSearch().truncated);

  /** The text when it is one `http` or `https` URL and a vault is open, else null. */
  private readonly linkUrl = computed(() => {
    const text = this.text().trim();
    return this.mode() === "notes" && this.workspace.vaultRoot() !== null && isUrl(text)
      ? text
      : null;
  });

  readonly items = computed<PaletteItem[]>(() => {
    this.opened();
    const text = this.text();
    switch (this.mode()) {
      case "notes":
        return searchItems({
          text,
          notes: this.noteSearch().matches,
          named: this.switcher.hasNoteNamed(text),
          commands: this.commands(),
          url: this.linkUrl(),
        });
      case "commands": {
        const all = this.commands();
        // Ranked by match; the group is a label at the end of the row.
        if (text) return searchCommands(all, text);
        // Recently run commands lead under "Recent", the rest follows by group.
        const recentIds = this.usedCommands();
        const ordered = recentFirst(all, (c) => c.id, recentIds);
        const recent = ordered.filter((c) => recentIds.includes(c.id));
        const rest = all
          .filter((c) => !recentIds.includes(c.id))
          .sort((a, b) => COMMAND_GROUPS.indexOf(a.group) - COMMAND_GROUPS.indexOf(b.group));
        let last: string | undefined;
        return [
          ...recent.map((command) => ({ command, group: "Recent" })),
          ...rest.map((command) => ({ command, group: command.group as string })),
        ].map(({ command, group }) => {
          const section =
            group === last
              ? undefined
              : group === "Recent"
                ? $localize`:@@command.group.recent:Recent`
                : commandGroupLabel(group as CommandGroup);
          last = group;
          return { kind: "command", command, section };
        });
      }
      case "headings":
        return filterBy(this.outline.headings(), text, (h) => h.text).map((heading) => ({
          kind: "heading",
          heading,
        }));
      case "tags":
        return filterBy(this.tagList(), text.replace(/^#/, ""), (t) => t.tag).map((tag) => ({
          kind: "tag",
          tag,
        }));
      case "templates": {
        const all = this.templateList();
        const list = text
          ? filterBy(all, text, (e) => e.name)
          : recentFirst(all, (e) => e.path, this.usedTemplates());
        return list.map((entry) => ({ kind: "template", entry }));
      }
      case "vaults":
        return filterBy(this.recentVaults.vaults(), text, (p) => p).map((path) => ({
          kind: "vault",
          path,
        }));
      case "choices":
        return filterBy(this.choices() ?? [], text, (c) => c.label).map((choice) => ({
          kind: "choice",
          choice,
        }));
    }
  });

  readonly selected = computed(() => this.picked() ?? firstChoice(this.items()));

  private commands() {
    return this.registry.available().sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Opens the overlay with `query` in the input: "" for notes, ">" for commands. */
  open(query = ""): void {
    this.choices.set(null);
    this.title.set(null);
    this.opened.update((n) => n + 1);
    this.prepared = null;
    this.query.set(query);
    this.apply();
    this.visible.set(true);
  }

  /** Opens the overlay in the templates mode; fails with the reason when none can be inserted. */
  async openTemplates(): Promise<void> {
    await this.templates.list();
    this.open(MODE_PREFIX.templates);
  }

  /**
   * Opens the overlay as the second step of a command: it lists `choices`, the input filters
   * them and Enter runs one. The choice that is `current` is not offered. `title` says what is
   * chosen.
   */
  choose(choices: readonly PaletteChoice[], title: string | null = null): void {
    this.open();
    this.title.set(title);
    this.choices.set(choices.filter((c) => !c.current));
  }

  close(): void {
    this.dropPause();
    this.visible.set(false);
    this.choices.set(null);
  }

  /** A typed text: the input shows it at once, the list after the pause. */
  setQuery(query: string): void {
    this.query.set(query);
    this.dropPause();
    this.pause = setTimeout(() => this.apply(), SEARCH_PAUSE_MS);
  }

  /** Brings the list up to the input now; a key that acts on the list calls this first. */
  flush(): void {
    if (this.pause !== undefined) this.apply();
  }

  private dropPause(): void {
    clearTimeout(this.pause);
    this.pause = undefined;
  }

  private apply(): void {
    this.dropPause();
    this.searched.set(this.query());
    this.picked.set(null);
    const mode = this.mode();
    if (mode === this.prepared) return;
    this.prepared = mode;
    this.notice.set(null);
    void this.prepare(mode);
  }

  /** Loads what a mode lists; a failure becomes the notice of the mode. */
  private async prepare(mode: PaletteMode): Promise<void> {
    try {
      switch (mode) {
        case "notes":
          await this.switcher.load();
          break;
        case "tags":
          this.tagList.set(await backend.tags());
          break;
        case "templates":
          this.templateList.set(await this.templates.list());
          break;
        case "vaults":
          await this.recentVaults.prune();
          break;
      }
    } catch (err) {
      if (this.mode() !== mode) return;
      if (mode === "templates") this.notice.set(String(err instanceof Error ? err.message : err));
      else if (mode === "tags") this.tagList.set([]);
    }
  }

  /** Moves the selection, wrapping around. */
  move(delta: number): void {
    this.flush();
    const n = this.items().length;
    if (n) this.picked.set((this.selected() + delta + n) % n);
  }

  /** What Enter runs: the selected row of the list of the text as it is typed now. */
  take(): PaletteItem | null {
    this.flush();
    return this.current();
  }

  /** The selected item; null when nothing matches. */
  current(): PaletteItem | null {
    return this.items()[this.selected()] ?? null;
  }

  /**
   * Runs an item and closes the overlay; `newTab` opens a note in a new tab. A PDF opens in its
   * tab, with or without `newTab`: it has no preview tab, and at most one tab shows it.
   */
  async run(item: PaletteItem, newTab = false): Promise<void> {
    switch (item.kind) {
      case "saveLink":
        this.close();
        if (newTab) this.newLink.openCollection(null, item.url);
        else await this.linkPaste.paste(item.url, null);
        return;
      case "note": {
        const root = item.match.entry.rootPath ?? this.workspace.vaultRoot();
        if (!root) return;
        this.close();
        const path = joinPath(root, item.match.entry.path);
        if (isPdfPath(path)) await this.readers.open(path);
        else if (newTab) await this.tabs.openInNewTab(path);
        else await this.tabs.openPreview(path);
        return;
      }
      case "createNote":
        this.close();
        await this.ops.createNoteForLink(item.name);
        return;
      case "command": {
        this.close();
        this.usedCommands.update((u) =>
          [item.command.id, ...u.filter((id) => id !== item.command.id)].slice(0, MAX_RECENT_USED),
        );
        this.registry.execute(item.command.id);
        return;
      }
      case "heading": {
        this.close();
        const handle = this.editor.editing() ? this.editor.handle : null;
        if (handle) handle.scrollToLine(item.heading.line);
        else this.doc.pendingLine.set(item.heading.line);
        return;
      }
      case "tag": {
        this.close();
        this.shell.show("search");
        const query = `tag:#${item.tag.tag.replace(/^#/, "")}`;
        const run = this.search.setQuery(query);
        this.search.remember(query);
        await run;
        return;
      }
      case "template":
        this.close();
        this.usedTemplates.update((u) =>
          [item.entry.path, ...u.filter((p) => p !== item.entry.path)].slice(0, MAX_RECENT_USED),
        );
        await this.templates.insert(item.entry);
        return;
      case "vault":
        this.close();
        await this.recentVaults.choose(item.path);
        return;
      case "choice":
        this.close();
        await item.choice.run();
        return;
    }
  }
}
