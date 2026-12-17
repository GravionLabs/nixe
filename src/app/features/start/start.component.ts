import { Component, computed, DestroyRef, effect, inject, output, signal } from "@angular/core";
import { HxButton, HxKbd, HxList, HxListRow, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";
import { listen } from "@tauri-apps/api/event";

import { isMobileOs } from "../../core/appearance/appearance-core";
import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { backend, SHARE_PENDING_EVENT } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { basename, joinPath } from "../../core/markdown/paths";
import { SettingsService } from "../../core/settings/settings.service";
import { fileLabel } from "../../core/switcher/fuzzy";
import { SwitcherService } from "../../core/switcher/switcher.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { missingMessage } from "../../core/workspace/recent-picker.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { uiLocale } from "../../core/i18n/ui-locale";

const MAX_NOTES = 8;
const MAX_VAULTS = 8;

interface StartAction {
  readonly id: string;
  readonly label: string;
  /** The path data of its 24 px line icon. */
  readonly icon: string;
  readonly primary?: boolean;
  /** The second line of the card: the day, for the daily note. */
  readonly detail?: "today";
}

const FILE_ICON = "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5";

/** Built per call, not at import: the labels are translated. */
const noVaultActions = (): readonly StartAction[] => [
  {
    id: "open-folder",
    label: $localize`:@@start.openFolder:Open folder`,
    primary: true,
    icon: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  },
  {
    id: "new-vault",
    label: $localize`:@@start.newVault:New vault`,
    icon: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6",
  },
  {
    id: "clone-vault",
    label: $localize`:@@start.cloneVault:Clone vault`,
    icon: "M12 3v12m0 0-4-4m4 4 4-4M4 21h16",
  },
  { id: "open-file", label: $localize`:@@start.openFile:Open file`, icon: FILE_ICON },
];

/** The actions that open a folder picker, which iOS and Android do not have. */
const FOLDER_PICKER_ACTIONS: readonly string[] = ["open-folder", "new-vault"];

const vaultActions = (): readonly StartAction[] => [
  {
    id: "daily-note",
    label: $localize`:@@start.dailyNote:Open the daily note`,
    primary: true,
    detail: "today",
    icon: "M8 2v4M16 2v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  },
  {
    id: "new-note",
    label: $localize`:@@start.newNote:New note`,
    icon: `${FILE_ICON}M12 12v6M9 15h6`,
  },
  {
    id: "quick-switcher",
    label: $localize`:@@start.quickSwitcher:Quick switcher`,
    icon: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3",
  },
  {
    id: "new-link",
    label: $localize`:@@start.newLink:New link`,
    icon: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  },
];

/** The day in words in the UI language, for example "Wednesday 2 December" or "Mittwoch, 2. Dezember". */
function dayInWords(date: Date): string {
  const locale = uiLocale() === "en-US" ? "en-GB" : uiLocale();
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(
    date,
  );
}

/**
 * The page of the empty tab: the ways to start, the recent vaults (on iOS and Android the device vaults)
 * or the recent notes.
 */
@Component({
  selector: "app-start",
  imports: [HxButton, HxKbd, HxList, HxListRow, HxMessage, HxSkeleton],
  templateUrl: "./start.component.html",
  styleUrl: "./start.component.css",
})
export class StartComponent {
  private readonly commands = inject(CommandRegistry);
  private readonly shortcuts = inject(ShortcutService);
  private readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly switcher = inject(SwitcherService);
  private readonly doc = inject(DocumentService);

  /** A message for the user, for example a vault that is gone or a note that cannot be opened. */
  readonly failed = output<string>();

  protected readonly onMobileOs = isMobileOs();
  /** The vaults in Documents; `null` until they were listed once. */
  protected readonly deviceVaults = signal<string[] | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected readonly inVault = computed(() => this.workspace.vaultRoot() !== null);

  /** The name of the vault folder. */
  protected readonly vaultName = computed(() => basename(this.workspace.vaultRoot() ?? ""));

  /** Read once, when the page is made: the page is not open over midnight for long. */
  protected readonly today = dayInWords(new Date());

  protected readonly fileIcon = FILE_ICON;

  /** Shared items that wait for a vault. */
  private readonly pending = signal(0);
  protected readonly pendingMessage = computed(() => {
    const count = this.pending();
    if (!count) return null;
    return count === 1
      ? $localize`:@@start.sharePending.one:${count}:count: shared item waits: open or clone a vault, it goes into its inbox.`
      : $localize`:@@start.sharePending.other:${count}:count: shared items wait: open or clone a vault, they go into its inbox.`;
  });

  protected readonly actions = computed(() =>
    (this.inVault()
      ? vaultActions()
      : noVaultActions().filter((a) => !this.onMobileOs || !FOLDER_PICKER_ACTIONS.includes(a.id))
    ).map((action) => ({
      ...action,
      // Without "Open folder", cloning is the main way to a vault.
      primary: action.primary || (this.onMobileOs && action.id === "clone-vault"),
      detail: action.detail === "today" ? this.today : null,
      shortcut: this.shortcuts.keys(action.id),
    })),
  );

  protected readonly notes = computed(() =>
    this.switcher
      .recentNotes()
      .slice(0, MAX_NOTES)
      .map((path) => ({ path, label: fileLabel(path) })),
  );

  protected readonly vaults = computed(() =>
    (this.onMobileOs
      ? (this.deviceVaults() ?? [])
      : this.settings.recentVaults().slice(0, MAX_VAULTS)
    ).map((path) => ({ path, name: basename(path) })),
  );

  constructor() {
    if (!this.onMobileOs) return;
    void this.loadDeviceVaults();
    // Only the mobile app has a share queue. Asked on each return to "no vault": the queue may
    // have been saved into a vault meanwhile.
    effect(() => {
      if (!this.inVault()) void this.loadPending();
    });
    void this.listenPending(inject(DestroyRef));
  }

  private async loadPending(): Promise<void> {
    try {
      this.pending.set(await backend.shareQueuePending());
    } catch (err) {
      console.warn("share queue not read", err);
    }
  }

  /** The app returned to the foreground and found entries without a vault. */
  private async listenPending(destroyed: DestroyRef): Promise<void> {
    try {
      const unlisten = await listen<number>(SHARE_PENDING_EVENT, (e) =>
        this.pending.set(e.payload),
      );
      if (destroyed.destroyed) unlisten();
      else destroyed.onDestroy(() => unlisten());
    } catch (err) {
      console.warn("share queue events unavailable", err);
    }
  }

  protected async loadDeviceVaults(): Promise<void> {
    this.loading.set(true);
    try {
      this.deviceVaults.set(await backend.deviceVaults());
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(commandErrorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected run(id: string): void {
    this.commands.execute(id);
  }

  protected async openNote(relative: string): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (root === null) return;
    try {
      await this.doc.open(joinPath(root, relative));
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected async openVault(path: string): Promise<void> {
    try {
      if (!(await this.workspace.openRecent(path))) this.failed.emit(missingMessage([path]));
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
