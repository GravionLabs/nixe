import type { ElementRef } from "@angular/core";
import {
  Component,
  ViewChild,
  afterRenderEffect,
  effect,
  inject,
  output,
  viewChild,
} from "@angular/core";
import { HxButton, HxDialog, HxInput, HxKbd } from "@gravionlabs/helix-ui";

import type { KeyHint } from "./key-hints.component";
import { KeyHintsComponent, isMac, modKey } from "./key-hints.component";
import { PREFIX_HINTS } from "../../core/commands/palette.service";
import type { PaletteItem, PaletteMode } from "../../core/commands/palette.service";
import { PaletteService } from "../../core/commands/palette.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { basename } from "../../core/markdown/paths";
import { highlightParts } from "../../core/switcher/fuzzy";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { detectPlatform } from "../../core/appearance/appearance-core";
import { isMobileLayout } from "../../core/shell/mobile-layout";

/** Built per call, not at import: the translation is loaded before the app starts, but a constant would be fixed earlier. */
const placeholders = (): Record<PaletteMode, string> => ({
  notes: $localize`:@@palette.placeholder.notes:Open note or run command…`,
  commands: $localize`:@@palette.placeholder.commands:Run a command…`,
  headings: $localize`:@@palette.placeholder.headings:Go to heading…`,
  tags: $localize`:@@palette.placeholder.tags:Search a tag…`,
  templates: $localize`:@@palette.placeholder.templates:Insert template…`,
  vaults: $localize`:@@palette.placeholder.vaults:Open recent vault…`,
  choices: $localize`:@@palette.placeholder.choices:Choose…`,
});

const emptyTexts = (): Record<PaletteMode, string> => ({
  notes: $localize`:@@palette.empty.notes:No notes`,
  commands: $localize`:@@palette.empty.commands:No matching command`,
  headings: $localize`:@@palette.empty.headings:No matching heading`,
  tags: $localize`:@@palette.empty.tags:No matching tag`,
  templates: $localize`:@@palette.empty.templates:No matching template`,
  vaults: $localize`:@@palette.empty.vaults:No recent vaults`,
  choices: $localize`:@@palette.empty.choices:Nothing to choose`,
});

const noMatchTexts = (): Record<PaletteMode, string> => ({
  notes: $localize`:@@palette.noMatch.notes:No notes match`,
  commands: $localize`:@@palette.noMatch.commands:No commands match`,
  headings: $localize`:@@palette.noMatch.headings:No headings match`,
  tags: $localize`:@@palette.noMatch.tags:No tags match`,
  templates: $localize`:@@palette.noMatch.templates:No templates match`,
  vaults: $localize`:@@palette.noMatch.vaults:No vaults match`,
  choices: $localize`:@@palette.noMatch.choices:Nothing matches`,
});

/** The one overlay: notes and commands, `>` commands only, `@` headings, `#` tags and `/` templates. */
@Component({
  selector: "app-palette",
  templateUrl: "./palette.component.html",
  styleUrl: "./palette.component.css",
  imports: [HxButton, HxDialog, HxInput, HxKbd, KeyHintsComponent],
})
export class PaletteComponent {
  protected readonly palette = inject(PaletteService);
  protected readonly shortcuts = inject(ShortcutService);

  readonly failed = output<string>();
  private readonly input = viewChild<ElementRef<HTMLInputElement>>("input");

  // A decorator query: signal queries are not registered when the specs run under the JIT compiler.
  @ViewChild("list") private readonly list?: ElementRef<HTMLUListElement>;

  protected readonly parts = highlightParts;
  protected readonly vaultName = basename;
  /** The phone layout (#152), also an iPhone in landscape: the palette opens anew each time, so the width at opening counts. */
  protected readonly mobile = isMobileLayout(
    window.innerWidth,
    detectPlatform(navigator.userAgent),
  );

  constructor() {
    effect(() => this.input()?.nativeElement.focus());
    // A changed query shows the list from its top.
    afterRenderEffect(() => {
      this.palette.searched();
      const list = this.list?.nativeElement;
      if (list) list.scrollTop = 0;
    });
    // The selection stays in view (#1881); the first row with the list at its top, so its heading shows.
    afterRenderEffect(() => {
      const index = this.palette.selected();
      const list = this.list?.nativeElement;
      if (!list) return;
      if (index === 0) list.scrollTop = 0;
      else list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    });
  }

  /** The title of the chooser names the input too, else what can be typed. */
  protected inputLabel(): string {
    return (
      this.palette.title() ??
      $localize`:@@palette.input.label:Find a note or a command, or type a prefix: > commands, @ headings, # tags, / templates`
    );
  }

  protected placeholder(): string {
    const title = this.palette.title();
    if (title !== null) return title;
    return this.palette.query() || this.palette.mode() === "choices"
      ? placeholders()[this.palette.mode()]
      : $localize`:@@palette.placeholder.empty:Open note or run command… (> commands, @ headings, # tags, / templates)`;
  }

  protected emptyText(): string {
    return emptyTexts()[this.palette.mode()];
  }

  protected key(item: PaletteItem): string {
    switch (item.kind) {
      case "saveLink":
        return `link:${item.url}`;
      case "note":
        return `${item.match.entry.rootPath ?? ""}${item.match.entry.path}`;
      case "createNote":
        return "createNote";
      case "command":
        return item.command.id;
      case "heading":
        return `${item.heading.line}`;
      case "tag":
        return item.tag.tag;
      case "template":
        return item.entry.path;
      case "vault":
        return item.path;
      case "choice":
        return item.choice.label;
    }
  }

  /** The keys of the dialog; with an empty input the prefixes lead. */
  protected hints(): KeyHint[] {
    const keys: KeyHint[] = [
      { keys: "↑↓", label: $localize`:@@palette.hint.move:move` },
      { keys: "Esc", label: $localize`:@@palette.hint.close:close` },
    ];
    if (!this.palette.searched() && this.palette.mode() !== "choices") {
      return [...PREFIX_HINTS.map((h) => ({ keys: h.prefix, label: h.label })), ...keys];
    }
    const mode = this.palette.mode();
    const kind = this.palette.current()?.kind;
    if (kind === "saveLink") {
      return [
        { keys: "Enter", label: $localize`:@@palette.hint.saveLink:save as link` },
        { keys: `${modKey()}+Enter`, label: $localize`:@@palette.hint.newLink:New link dialog` },
        ...keys,
      ];
    }
    if (kind === "createNote") {
      return [{ keys: "Enter", label: $localize`:@@palette.hint.create:to create` }, ...keys];
    }
    if (mode === "notes" && kind !== "command") {
      return [
        { keys: "Enter", label: $localize`:@@palette.hint.open:open` },
        { keys: `${modKey()}+Enter`, label: $localize`:@@palette.hint.newTab:new tab` },
        ...keys,
      ];
    }
    const label =
      kind === "command" || mode === "commands"
        ? $localize`:@@palette.hint.run:run`
        : mode === "templates"
          ? $localize`:@@palette.hint.insert:insert`
          : $localize`:@@palette.hint.open:open`;
    return [{ keys: "Enter", label }, ...keys];
  }

  /** How many rows are results; *Create note* is an offer, not one. */
  protected results(): number {
    return this.palette.items().filter((item) => item.kind !== "createNote").length;
  }

  /** Live region text when nothing is listed; with results the template shows the count. */
  protected emptyAnnouncement(): string {
    return this.palette.text().trim()
      ? noMatchTexts()[this.palette.mode()]
      : emptyTexts()[this.palette.mode()];
  }

  protected onInput(event: Event): void {
    this.palette.setQuery((event.target as HTMLInputElement).value);
  }

  protected onKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowDown":
        this.palette.move(1);
        break;
      case "ArrowUp":
        this.palette.move(-1);
        break;
      case "Enter": {
        const item = this.palette.take();
        if (item) void this.run(item, isMac() ? event.metaKey : event.ctrlKey);
        break;
      }
      case "Escape":
        this.palette.close();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  protected async run(item: PaletteItem, newTab = false): Promise<void> {
    try {
      await this.palette.run(item, newTab);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
