import { NgTemplateOutlet } from "@angular/common";
import { Component, type OnInit, inject, output, signal } from "@angular/core";
import { FormField, form, submit, validate } from "@angular/forms/signals";
import {
  HxButton,
  HxConfirmationService,
  HxField,
  HxForm,
  HxInput,
  HxMessage,
  HxProgressBar,
  HxSkeleton,
} from "@gravionlabs/helix-ui";

import type { ProfileRepository, RepositoryReview } from "../../core/file/backend";
import { isCloneUrl } from "../../core/git/clone.service";
import { commandErrorMessage, commandErrorOf } from "../../core/i18n/command-error";
import { SettingsService } from "../../core/settings/settings.service";
import { VaultProfilesService } from "../../core/workspace/vault-profiles.service";
import { RepositoryReviewComponent } from "./repository-review.component";

/**
 * The Git repositories with profiles in the dialog `Vault profiles…` (#1246, ADR 0020): add, update
 * on request, remove. What a fetch brings is shown and confirmed before it takes effect.
 */
@Component({
  selector: "app-profile-repositories",
  templateUrl: "./profile-repositories.component.html",
  styleUrl: "./vault-profiles.component.css",
  imports: [
    FormField,
    HxButton,
    HxField,
    HxForm,
    HxInput,
    HxMessage,
    HxProgressBar,
    HxSkeleton,
    NgTemplateOutlet,
    RepositoryReviewComponent,
  ],
})
export class ProfileRepositoriesComponent implements OnInit {
  private readonly service = inject(VaultProfilesService);
  private readonly settings = inject(SettingsService);
  private readonly confirmation = inject(HxConfirmationService);

  /** The profiles that are offered changed. */
  readonly changed = output<void>();

  protected readonly repositories = signal<ProfileRepository[]>([]);
  protected readonly review = signal<RepositoryReview | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal("");
  protected readonly error = signal("");
  /** A result that is no error, for example that there is nothing newer. */
  protected readonly notice = signal("");
  /** What is under way: `add`, or the id of a repository. */
  protected readonly busy = signal<string | null>(null);
  /** The last value of `busy`: where the outcome shows. */
  protected readonly last = signal("");
  /** Whether a fetch over the network is under way. */
  protected readonly fetching = signal(false);

  private readonly values = signal({ url: "" });
  protected readonly addForm = form(this.values, (path) => {
    validate(path.url, ({ value }) =>
      isCloneUrl(value(), this.settings.gitEnterpriseHost())
        ? undefined
        : {
            kind: "url",
            message: $localize`:@@vaultProfiles.repositories.url.invalid:Enter an https URL of GitHub or your GitHub Enterprise host.`,
          },
    );
  });

  ngOnInit(): void {
    void this.load();
  }

  /** Whether a URL was typed that is not added yet. */
  hasDraft(): boolean {
    return this.values().url.trim() !== "";
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.repositories.set(await this.service.repositories());
      this.loadError.set("");
    } catch (err) {
      this.loadError.set(commandErrorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  /** Runs one action at a time; a failure is shown. */
  private async run(what: string, action: () => Promise<void>): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(what);
    this.last.set(what);
    this.error.set("");
    this.notice.set("");
    try {
      await action();
    } catch (err) {
      const code = commandErrorOf(err)?.code;
      this.error.set(
        code === "auth-required" || code === "auth-failed"
          ? $localize`:@@vaultProfiles.repositories.auth:GitHub needs a valid sign-in. Sign in in the settings under Sync, then try again.`
          : commandErrorMessage(err),
      );
    } finally {
      this.busy.set(null);
    }
  }

  /** Runs a fetch, with a progress bar. */
  private async fetch<T>(call: () => Promise<T>): Promise<T> {
    this.fetching.set(true);
    try {
      return await call();
    } finally {
      this.fetching.set(false);
    }
  }

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.addForm, async () => {
      await this.run("add", async () => {
        const url = this.values().url.trim();
        this.review.set(await this.fetch(() => this.service.addRepository(url)));
      });
      return undefined;
    });
  }

  protected update(id: string): Promise<void> {
    return this.run(id, async () => {
      const review = await this.fetch(() => this.service.updateRepository(id));
      if (review.commit === review.confirmed) {
        this.notice.set(
          $localize`:@@vaultProfiles.repositories.current:${id}:repository: has nothing new.`,
        );
        // The fetch may have brought back a clone that was lost.
        await this.load();
        this.changed.emit();
      } else {
        this.review.set(review);
      }
    });
  }

  /** The user read the review: its commit takes effect. */
  protected async confirm(review: RepositoryReview, addForm: HxForm): Promise<void> {
    this.review.set(null);
    const isNew = review.confirmed === null;
    await this.run(isNew ? "add" : review.id, async () => {
      await this.service.confirmRepository(review.id, review.commit);
      if (isNew) {
        this.addForm().reset({ url: "" });
        addForm.reset();
      }
      await this.load();
      this.changed.emit();
    });
  }

  /** Nothing takes effect; a repository that was being added is dropped. */
  protected async cancel(review: RepositoryReview): Promise<void> {
    this.review.set(null);
    if (review.confirmed !== null) return;
    await this.run("add", () => this.service.discardRepository(review.id));
  }

  protected async remove(id: string): Promise<void> {
    if (this.busy() !== null) return;
    const confirmed = await this.confirmation.confirmAsync({
      header: $localize`:@@vaultProfiles.repositories.remove.header:Remove repository`,
      message: $localize`:@@vaultProfiles.repositories.remove.message:Remove ${id}:repository: with its profiles? Vaults made from them stay as they are.`,
      acceptLabel: $localize`:@@vaultProfiles.repositories.remove.accept:Remove`,
      acceptSeverity: "danger",
      rejectLabel: $localize`:@@common.cancel:Cancel`,
    });
    if (!confirmed) return;
    await this.run(id, async () => {
      try {
        await this.service.removeRepository(id);
      } finally {
        await this.load();
        this.changed.emit();
      }
    });
  }
}
