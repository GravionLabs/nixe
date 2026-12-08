import type { ElementRef } from "@angular/core";
import { Component, computed, effect, inject, output, signal, viewChild } from "@angular/core";
import { HxAppToolbar } from "@gravionlabs/helix-app/frame";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxInput, HxMenu, HxTooltip } from "@gravionlabs/helix-ui";

import type { Command } from "../../core/commands/command-registry";
import { CommandRegistry, isAvailable } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { ShellService } from "../../core/shell/shell.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import type { ViewMode } from "../../core/settings/settings-core";
import { SettingsService } from "../../core/settings/settings.service";
import { toolbarButtons } from "../../core/settings/toolbar-core";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import type { Crumb } from "./breadcrumb";
import { breadcrumb } from "./breadcrumb";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { TOOLBAR_MENU } from "./toolbar-commands";

/**
 * The slim bar of the open note: back and forward, the title, the view mode and properties controls,
 * the buttons of the setting `toolbarCommands` and the "…" menu. The panel opens from the right rail. Everything else (sidebar, open, zoom, version, LaTeX, theme) lives in the activity bar, the status
 * bar, the settings page and the command palette.
 */
@Component({
  selector: "app-toolbar",
  imports: [HxAppToolbar, HxButton, HxInput, HxMenu, HxTooltip],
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

  protected readonly modes: readonly {
    id: ViewMode;
    label: string;
    shortcut: string;
    icon: string;
  }[] = [
    {
      id: "live",
      label: $localize`:@@toolbar.mode.live:Live preview`,
      shortcut: "toggle-editor",
      icon: "M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1zM14 7l3 3",
    },
    {
      id: "source",
      label: $localize`:@@toolbar.mode.source:Source`,
      shortcut: "toggle-editor",
      icon: "M8 7l-5 5 5 5M16 7l5 5-5 5",
    },
    {
      id: "reading",
      label: $localize`:@@toolbar.mode.reading:Reading`,
      shortcut: "toggle-reading",
      icon: "M12 6.5C10 5 7 4.5 3 5v13c4-.5 7 0 9 1.5 2-1.5 5-2 9-1.5V5c-4-.5-7 0-9 1.5zM12 6.5v13",
    },
  ];

  /** The commands with a button; the terminal toggle only where the terminal is available. */
  protected readonly buttons = computed<Command[]>(() =>
    toolbarButtons(this.settings.toolbarCommands(), this.commands.all()).filter(
      (command) => command.id !== "toggle-terminal" || this.terminal.available(),
    ),
  );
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
    const groups = TOOLBAR_MENU.map((ids) =>
      ids
        .map((id) => byId.get(id))
        .filter((command) => command !== undefined)
        .map<HxMenuItem>((command) => ({
          label: command.title,
          disabled: !isAvailable(command),
          command: () => this.run(command.id),
        })),
    ).filter((group) => group.length > 0);
    this.menuItems.set(
      groups.flatMap((group, i) => (i > 0 ? [{ separator: true }, ...group] : group)),
    );
    menu.toggle(event);
  }

  /** The accessible name of a pinned script button. */
  protected scriptLabel(name: string): string {
    return $localize`:Accessible name of a pinned script button in the toolbar@@toolbar.script.label:Script: ${name}:name:`;
  }

  /** No note, or an external change that holds the editor open, leaves the mode as it is. */
  protected modeDisabled(): boolean {
    return this.doc.path() === null || (this.editor.editing() && this.editor.blocked());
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
