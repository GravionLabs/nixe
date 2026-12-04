import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import {
  HxButton,
  HxConfirmationService,
  HxInput,
  HxList,
  HxListRow,
  HxSelectButton,
  HxTooltip,
} from "@gravionlabs/helix-ui";

import type { ReviewHunk } from "../../core/file/backend";
import { diffLines, diffStat } from "../../core/git/line-diff";
import { ReviewService } from "../../core/git/review.service";
import { pluralForm } from "../../core/i18n/ui-locale";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { DiffComponent } from "../../shared/diff/diff.component";
import { EmptyStateComponent } from "../../shared/panel/empty-state.component";
import { NoteRowComponent } from "../../shared/panel/note-row.component";
import { NoteTitleComponent } from "../../shared/panel/note-title.component";

/**
 * The review of one suggestion in the main area (#322): the list of its notes and the compare
 * view of the selected note with its sections, the conflicts and the finish button.
 */
@Component({
  selector: "app-review-tab",
  imports: [
    DiffComponent,
    NoteRowComponent,
    NoteTitleComponent,
    HxButton,
    HxInput,
    HxList,
    HxListRow,
    HxSelectButton,
    HxTooltip,
    EmptyStateComponent,
  ],
  templateUrl: "./review-tab.component.html",
  styleUrl: "./review-tab.component.css",
})
export class ReviewTabComponent {
  protected readonly review = inject(ReviewService);
  private readonly tabs = inject(TabsService);
  private readonly tab = inject(CURRENT_TAB);

  private readonly confirmation = inject(HxConfirmationService);

  protected readonly deleted = $localize`:@@review.deleted:(deleted)`;
  protected readonly mode = signal<"sections" | "source" | "rendered">("sections");
  protected readonly modes = [
    { label: $localize`:@@review.mode.sections:Sections`, value: "sections" },
    { label: $localize`:@@compare.mode.source:Source`, value: "source" },
    { label: $localize`:@@compare.mode.rendered:Rendered`, value: "rendered" },
  ];
  protected readonly resolutions = [
    { label: $localize`:@@review.resolve.mine:Keep mine`, value: "mine" },
    { label: $localize`:@@review.resolve.branch:Use suggestion`, value: "branch" },
  ];
  protected readonly verdicts = [
    { label: $localize`:@@review.verdict.accept:Accept section`, value: true },
    { label: $localize`:@@review.verdict.reject:Reject section`, value: false },
  ];
  /** The section whose text is being edited, as `path#index`. */
  protected readonly editing = signal<string | null>(null);

  protected readonly stat = computed(() => {
    const d = this.review.diff();
    return diffStat(d ? diffLines(d.oldText, d.newText) : []);
  });

  protected readonly sections = computed(() => {
    const path = this.review.selected();
    return path ? (this.review.hunks()[path] ?? []) : [];
  });

  constructor() {
    // The first note is shown as soon as the list is there.
    effect(() => {
      const changes = this.review.changes();
      if (changes.length > 0 && this.review.selected() === null)
        untracked(() => void this.review.select(changes[0]));
    });
  }

  protected stateLabel(state: ReturnType<ReviewService["stateOf"]>): string {
    switch (state) {
      case "accepted":
        return $localize`:State of a suggestion - all of it was accepted@@review.state.accepted:accepted`;
      case "rejected":
        return $localize`:State of a suggestion - all of it was rejected@@review.state.rejected:rejected`;
      default:
        return $localize`:State of a suggestion - some sections were accepted, some rejected@@review.state.partial:partial`;
    }
  }

  protected conflictLabel(path: string): string {
    return $localize`:@@review.conflict.versionOf:Version of ${path}:path:`;
  }
  protected acceptLabel(path: string): string {
    return $localize`:@@review.note.acceptLabel:Accept ${path}:path:`;
  }
  protected rejectLabel(path: string): string {
    return $localize`:@@review.note.rejectLabel:Reject ${path}:path:`;
  }
  protected sectionLabel(oldStart: number): string {
    return $localize`:@@review.section.label:Section at line ${oldStart + 1}:line:`;
  }

  protected edit(path: string, section: ReviewHunk): void {
    this.editing.set(`${path}#${section.index}`);
  }

  protected saveEdit(path: string, index: number, text: string): void {
    this.review.editHunk(path, index, text);
    this.editing.set(null);
  }

  /** Asks first: taking the suggestion over removes it, which cannot be undone. */
  protected async finish(): Promise<void> {
    const asked = this.review.open();
    if (!asked) return;
    const notes = this.review.accepted();
    const confirmed = await this.confirmation.confirmAsync({
      header: $localize`:@@review.finish.header:Finish review`,
      message:
        pluralForm(notes) === "one"
          ? $localize`:@@review.finish.confirm.one:Take over ${notes}:count: note and remove the suggestion?`
          : $localize`:@@review.finish.confirm.other:Take over ${notes}:count: notes and remove the suggestion?`,
      acceptLabel: $localize`:@@common.confirm:Confirm`,
      acceptSeverity: "danger",
      rejectLabel: $localize`:@@common.cancel:Cancel`,
    });
    // The suggestion can change while the question is open: the answer is for the one asked about.
    const open = this.review.open();
    if (!confirmed || open?.name !== asked.name || open.tip !== asked.tip) return;
    await this.review.finish();
    if (this.review.open() !== null) return;
    // The suggestion is taken over and gone: its tab goes with it.
    const pane = this.tabs.panes().find((p) => p.tabs.includes(this.tab));
    if (pane) this.tabs.closeTab(pane.id, this.tab.id);
  }
}
