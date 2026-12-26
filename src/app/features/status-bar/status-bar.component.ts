import {
  Component,
  ElementRef,
  Injector,
  afterEveryRender,
  afterNextRender,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-app";
import {
  HxStatusAppVersion,
  HxStatusBar,
  HxStatusItem,
  HxStatusUpdate,
  HxStatusZoom,
} from "@gravionlabs/helix-app/workbench";
import { HxTooltip } from "@gravionlabs/helix-ui";

import { DocumentService } from "../../core/file/document.service";
import { EditorService } from "../../core/editor/editor.service";
import { readingTime } from "../../core/editor/text-stats";
import type { PdfFile } from "../../core/pdf/pdf-file";
import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { BacklinksService } from "../../core/index/backlinks.service";
import { ChangesService } from "../../core/git/changes.service";
import { GitService } from "../../core/git/git.service";
import { IndexService } from "../../core/index/index.service";
import { ReviewService } from "../../core/git/review.service";
import { ScriptTriggersService } from "../../core/scripts/script-triggers.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { SettingsService, ZOOM_MAX, ZOOM_MIN } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { PDF_ZOOM_MAX } from "../../core/pdf/pdf-zoom";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";

/**
 * Bottom bar, always visible on desktop: Git at the start (only in a repository), the button of a hidden
 * terminal, zoom (of the notes, or of the active PDF), version, update state and the shortcuts at the end. Another item is one more
 * `hx-status-item` in a slot; nothing else changes. On iOS the bar is not rendered; the version is on the settings page.
 */
@Component({
  selector: "app-status-bar",
  imports: [HxStatusBar, HxStatusItem, HxStatusZoom, HxStatusAppVersion, HxStatusUpdate, HxTooltip],
  templateUrl: "./status-bar.component.html",
  styles: `
    :host {
      display: block;
    }

    /* The compiled template keeps no space between the parts of an item (#1844). */
    .changes,
    .sync,
    .script-stop {
      margin-inline-start: var(--h-space-2);
    }

    /*
     * Helix 23.17.0 keeps a button item at its width and shrinks the start group below its content, so
     * that its items run under the end group (#1909). Here both groups shrink alike and the items with a
     * text end in an ellipsis. The icons, the zoom and the version keep their width.
     */
    :host ::ng-deep .hx-status-start {
      flex-shrink: 1;
    }

    :host ::ng-deep :is(.hx-status-item:not(.terminal-show, .shortcuts), hx-status-update) {
      min-width: 0;
    }

    :host ::ng-deep hx-status-update {
      display: flex;
    }

    :host ::ng-deep .hx-status-item:not(.terminal-show, .shortcuts) > button.hx-status-control {
      display: block;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      line-height: 18px;
    }
  `,
})
export class StatusBarComponent {
  protected readonly shortcuts = inject(ShortcutService);
  protected readonly git = inject(GitService);
  protected readonly changes = inject(ChangesService);
  protected readonly review = inject(ReviewService);
  protected readonly shell = inject(ShellService);
  protected readonly settings = inject(SettingsService);
  protected readonly commands = inject(CommandRegistry);
  protected readonly editor = inject(EditorService);
  protected readonly doc = inject(DocumentService);
  protected readonly links = inject(BacklinksService);
  protected readonly terminal = inject(TerminalService);
  protected readonly index = inject(IndexService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly scripts = inject(ScriptsService);
  protected readonly triggers = inject(ScriptTriggersService);
  protected readonly readingTime = readingTime;
  protected readonly detachedHead = $localize`:@@statusbar.git.detached:detached HEAD`;

  protected gitLabel(branch: string | null): string {
    const name = branch ?? this.detachedHead;
    return $localize`:Accessible name of the Git item in the status bar@@statusbar.git.label:Git: ${name}:branch:`;
  }

  protected stopScriptLabel(name: string): string {
    return $localize`:@@statusbar.script.stopLabel:Stop the script ${name}:name:`;
  }

  protected stopTriggerLabel(name: string): string {
    return $localize`:@@statusbar.trigger.stopLabel:Stop the triggered run of the script ${name}:name:`;
  }

  protected failedTriggerLabel(name: string): string {
    return $localize`:@@statusbar.trigger.failedLabel:Show the failed triggered run of the script ${name}:name:`;
  }

  protected readonly zoomMin = ZOOM_MIN;
  protected readonly zoomMax = ZOOM_MAX;
  protected readonly pdfZoomMax = PDF_ZOOM_MAX;
  /** The PDF of the active tab: the zoom item shows and changes its zoom instead of the notes'. */
  protected readonly pdf = inject(TabsService).activePdf;
  /** The value `hx-status-zoom` reported and holds until it is given the zoom of the PDF again. */
  protected readonly reported = signal<number | null>(null);
  private readonly injector = inject(Injector);
  /** The bar is for the desktop shell; iOS has none. */
  protected readonly shown = getHxPlatformKind(getHxPlatform()) !== "mobile";

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    // `hx-status-item` renders its button itself and forwards no `aria-keyshortcuts` to it.
    afterEveryRender(() => {
      const button = this.host.nativeElement.querySelector(".terminal-show button");
      const keys = this.shortcuts.aria("toggle-terminal");
      if (keys) button?.setAttribute("aria-keyshortcuts", keys);
      else button?.removeAttribute("aria-keyshortcuts");
    });
    // The links panel reads the lists only while it is mounted; the count in the bar must follow the index too.
    effect(() => {
      this.links.key();
      untracked(() => void this.links.refresh());
    });
  }

  /**
   * `hx-status-zoom` reports a value, not a button: with a step of 1 and a reset of 0, which no PDF
   * zoom has, 0 is *Fit width* and every other value says which way to step.
   */
  protected zoomPdf(pdf: PdfFile, value: number): void {
    // The item keeps the value it reports; a press that leaves the zoom as it was (*Fit width* while
    // fitted, a limit) changes no binding, so bind that value first and the real zoom after it.
    this.reported.set(value);
    afterNextRender(() => this.reported.set(null), { injector: this.injector });
    if (value === 0) pdf.fitWidth();
    else if (value > pdf.scale()) pdf.zoomIn();
    else pdf.zoomOut();
  }

  /** Reads the vault again, which also tries once more to watch it. */
  protected refreshVault(): void {
    void this.workspace.refresh();
  }

  /** Opens the list of the notes the last pull changed. */
  protected showPulled(): void {
    void this.changes.showSync();
    this.shell.show("git");
  }

  /** Opens the Git view, which lists the suggestions waiting for review. */
  protected showReview(): void {
    this.shell.show("git");
  }
}
