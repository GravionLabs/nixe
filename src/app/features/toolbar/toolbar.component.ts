import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  output,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { HxAppToolbar } from "@gravionlabs/helix-app/workbench";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxDivider, HxInput, HxMenu, HxTooltip } from "@gravionlabs/helix-ui";

import type { Command } from "../../core/commands/command-registry";
import { CommandRegistry, isAvailable } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { ShellService } from "../../core/shell/shell.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { SettingsService } from "../../core/settings/settings.service";
import { type ToolbarButton, toolbarGroups } from "../../core/settings/toolbar-core";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import type { Crumb } from "./breadcrumb";
import { breadcrumb } from "./breadcrumb";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { TOOLBAR_MENU, visibleCount } from "./toolbar-commands";
import { viewModeDisabled, viewModes } from "./view-modes";

/**
 * The slim bar of the open note: back and forward, the title, the view mode and properties controls,
 * the buttons of the setting `toolbarCommands` and the "…" menu. Command buttons that do not fit move into that menu,
 * the last one first. The panel opens from the right rail. Everything else (sidebar, open, zoom, version, LaTeX, theme) lives in the activity bar, the status
 * bar, the settings page and the command palette.
 */
@Component({
  selector: "app-toolbar",
  imports: [HxAppToolbar, HxButton, HxDivider, HxInput, HxMenu, HxTooltip],
  templateUrl: "./toolbar.component.html",
  styleUrl: "./toolbar.component.css",
})
export class ToolbarComponent {
  protected readonly doc = inject(DocumentService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly settings = inject(SettingsService);
  protected readonly editor = inject(EditorService);
  protected readonly terminal = inject(TerminalService);
  protected readonly scripts = inject(ScriptsService);
  private readonly commands = inject(CommandRegistry);
  private readonly shell = inject(ShellService);
  private readonly ops = inject(VaultOpsService);
  protected readonly shortcuts = inject(ShortcutService);

  readonly failed = output<string>();

  protected readonly modes = viewModes();

  /** The commands with a button and the separators before them; the terminal toggle only where the terminal is available. */
  protected readonly buttons = computed<ToolbarButton[]>(() =>
    toolbarGroups(
      this.settings.toolbarCommands(),
      this.commands
        .all()
        .filter((command) => command.id !== "toggle-terminal" || this.terminal.available()),
    ),
  );
  /** How many command buttons fit; all of them until the bar is measured. */
  private readonly fitting = signal(Number.MAX_SAFE_INTEGER);
  protected readonly shown = computed(() => this.buttons().slice(0, this.fitting()));
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Counts the size changes of the bar and of the parts that are measured. */
  private readonly resized = signal(0);
  private observer: ResizeObserver | null = null;
  /** The observed measure of the note name; a new one comes with every rename. */
  private probe: Element | null = null;
  /** The width the path needs; kept while the name is edited. */
  private pathWidth = 0;

  /** The entries of the "…" menu, built when it opens. */
  protected readonly menuItems = signal<HxMenuItem[]>([]);

  private commandsById(): Map<string, Command> {
    return new Map(this.commands.all().map((command) => [command.id, command]));
  }

  protected available(command: Command): boolean {
    return isAvailable(command);
  }

  protected toggleMenu(menu: HxMenu, event: Event): void {
    const byId = this.commandsById();
    const groups = [
      this.buttons()
        .slice(this.shown().length)
        .map((button) => button.command),
      ...TOOLBAR_MENU.map((ids) =>
        ids.map((id) => byId.get(id)).filter((command) => command !== undefined),
      ),
    ]
      .filter((group) => group.length > 0)
      .map((group) =>
        group.map<HxMenuItem>((command) => ({
          label: command.title,
          disabled: !isAvailable(command),
          command: () => this.run(command.id),
        })),
      );
    this.menuItems.set(
      groups.flatMap((group, i) => (i > 0 ? [{ separator: true }, ...group] : group)),
    );
    menu.toggle(event);
  }

  /** The accessible name of a pinned script button. */
  protected scriptLabel(name: string): string {
    return $localize`:Accessible name of a pinned script button in the toolbar@@toolbar.script.label:Script: ${name}:name:`;
  }

  protected modeDisabled(): boolean {
    return viewModeDisabled(this.doc, this.editor);
  }

  /** The path of the note as segments. */
  protected readonly crumbs = computed<Crumb[]>(() =>
    breadcrumb(this.doc.path(), this.workspace.vaultRoot()),
  );
  /** True while the note name is edited in place. */
  protected readonly renaming = signal(false);
  private readonly renameInput = viewChild<ElementRef<HTMLInputElement>>("renameInput");
  private renameDone = false;

  constructor() {
    effect(() => {
      const input = this.renameInput()?.nativeElement;
      if (!input) return;
      input.focus();
      const dot = input.value.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
    });
    // Another note ends a rename that is still open.
    effect(() => {
      this.doc.path();
      this.renaming.set(false);
    });

    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => this.resized.update((n) => n + 1));
      this.observer = observer;
      const host = this.host.nativeElement;
      observer.observe(host);
      // The controls can grow while the bar keeps its size: the phone sizes of `styles.scss` apply at
      // 600 px, maybe after the bar was measured at that width.
      for (const part of host.querySelectorAll(".hx-app-toolbar-start, .modes, button.more")) {
        observer.observe(part, { box: "border-box" });
      }
      this.observeProbe();
      destroy.onDestroy(() => observer.disconnect());
    });
    // Whatever changes the room of the command buttons measures it again.
    afterRenderEffect(() => {
      this.resized();
      this.buttons();
      this.scripts.pinned();
      this.crumbs();
      this.renaming();
      untracked(() => {
        this.observeProbe();
        this.fit();
      });
    });
  }

  /** Observes the current measure of the note name, which a transition can resize after the buttons. */
  private observeProbe(): void {
    const probe = this.host.nativeElement.querySelector(".probe");
    // Observing a target again reports it again, which would measure without end.
    if (!this.observer || probe === this.probe) return;
    if (this.probe) this.observer.unobserve(this.probe);
    if (probe) this.observer.observe(probe);
    this.probe = probe;
  }

  /**
   * Counts the command buttons that fit beside back and forward, the path with 12 characters of the note name and
   * the fixed controls of the end. None of these widths depends on the count, so a button leaves and returns at the
   * same window width.
   */
  private fit(): void {
    const host = this.host.nativeElement;
    const bar = host.querySelector<HTMLElement>("hx-app-toolbar");
    const start = bar?.querySelector<HTMLElement>(".hx-app-toolbar-start");
    const end = bar?.querySelector<HTMLElement>(".hx-app-toolbar-end");
    const more = end?.querySelector<HTMLElement>("button.more");
    if (!bar || !start || !end || !more) return;
    const width = (element: Element) => element.getBoundingClientRect().width;
    const px = (value: string) => Number.parseFloat(value) || 0;
    const barWidth = width(bar);
    // Not laid out (hidden, or no layout engine): nothing to decide.
    if (barWidth === 0) return;

    const style = getComputedStyle(bar);
    const gap = px(getComputedStyle(end).columnGap);
    const fixed = [...end.children].filter((child) => !child.classList.contains("command"));
    // A separator before a button is as wide as the one after the view modes.
    const divider = end.querySelector<HTMLElement>(".divider.fixed");
    const available =
      barWidth -
      px(style.paddingLeft) -
      px(style.paddingRight) -
      2 * px(style.columnGap) -
      width(start) -
      this.measurePath(bar) -
      fixed.reduce((sum, child) => sum + width(child), 0) -
      gap * (fixed.length - 1);
    // The command buttons are icon-only like the "…" button, so its width stands for each.
    const count = visibleCount(
      available,
      this.buttons().map(
        (button) => width(more) + gap + (button.divided && divider ? width(divider) + gap : 0),
      ),
    );

    // A focused button that is about to leave hands the focus to "…".
    const commands = [...end.querySelectorAll("button.command")];
    if (commands.slice(count).some((button) => button === document.activeElement)) more.focus();
    this.fitting.set(count);
  }

  /** The width of the path with its labels of folders cut away and 12 characters left for the note name. */
  private measurePath(bar: HTMLElement): number {
    if (this.renaming()) return this.pathWidth;
    const parts = [...bar.querySelectorAll(".crumbs > :is(.sep, .crumb)")];
    this.pathWidth = parts.reduce((sum, part) => {
      const label = part.querySelector(".label")?.getBoundingClientRect().width ?? 0;
      const name = part.querySelector(".probe")?.getBoundingClientRect().width ?? 0;
      return sum + part.getBoundingClientRect().width - label + name;
    }, 0);
    return this.pathWidth;
  }

  /** Shows the folder in the file tree. */
  protected async revealFolder(dir: string): Promise<void> {
    try {
      this.shell.show("files");
      // The folder itself is expanded too: the path below it leads through it.
      await this.workspace.reveal(`${dir}/.`);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected startRename(): void {
    if (this.doc.path() === null) return;
    this.renameDone = false;
    this.renaming.set(true);
  }

  protected async commitRename(input: HTMLInputElement): Promise<void> {
    if (this.renameDone) return;
    this.renameDone = true;
    const path = this.doc.path();
    this.renaming.set(false);
    if (!path || input.value.trim() === this.crumbs().at(-1)?.label) return;
    try {
      await this.ops.rename(path, input.value);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected cancelRename(): void {
    this.renameDone = true;
    this.renaming.set(false);
  }

  /** Runs the same command as the shortcut and the palette entry. */
  protected run(id: string): void {
    this.commands.execute(id);
  }
}
