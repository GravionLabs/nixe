import { Component, computed, input, output } from "@angular/core";
import { HxButton, HxDialog, HxMessage } from "@gravionlabs/helix-ui";

import type { RepositoryReview, ReviewedProfile } from "../../core/file/backend";
import { uiLocale } from "../../core/i18n/ui-locale";

function changeLabels(): Record<ReviewedProfile["change"], string> {
  return {
    added: $localize`:@@repositoryReview.added:new`,
    changed: $localize`:@@repositoryReview.changed:changed`,
    removed: $localize`:@@repositoryReview.removed:removed`,
    unchanged: $localize`:@@repositoryReview.unchanged:unchanged`,
  };
}

/**
 * What a fetched commit of a Git repository brings (#1246, ADR 0020): every text that is new or
 * differs, as plain source, for the user to confirm. Nothing here is rendered as Markdown or HTML.
 */
@Component({
  selector: "app-repository-review",
  templateUrl: "./repository-review.component.html",
  styleUrl: "./repository-review.component.css",
  imports: [HxButton, HxDialog, HxMessage],
})
export class RepositoryReviewComponent {
  readonly review = input.required<RepositoryReview>();
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
  /** The dialog also reports that it was hidden after an answer. */
  private answered = false;

  protected readonly changes = changeLabels();
  protected readonly isNew = computed(() => this.review().confirmed === null);
  /** A new repository needs a profile that can be used. */
  protected readonly canConfirm = computed(
    () => !this.isNew() || this.review().profiles.length > 0,
  );
  protected readonly nothingChanges = computed(() =>
    this.review().profiles.every((profile) => profile.change === "unchanged"),
  );

  protected nameOf(profile: ReviewedProfile): string {
    return profile.name[uiLocale().split("-")[0]] ?? profile.name["en"] ?? profile.id;
  }

  protected confirm(): void {
    if (this.answered) return;
    this.answered = true;
    this.confirmed.emit();
  }

  protected cancel(): void {
    if (this.answered) return;
    this.answered = true;
    this.cancelled.emit();
  }
}
