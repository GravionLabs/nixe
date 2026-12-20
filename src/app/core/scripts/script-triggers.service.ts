import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { listen } from "@tauri-apps/api/event";

import { CommandRegistry } from "../commands/command-registry";
import type { OfferedFile, ScriptTriggerEvent } from "../file/backend";
import { SCRIPT_TRIGGER_EVENT, backend } from "../file/backend";
import { ReviewService } from "../git/review.service";
import { SettingsService } from "../settings/settings.service";
import { ShellService } from "../shell/shell.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { scriptsSupported } from "./scripts-platform";
import { ScriptsService } from "./scripts.service";
import type { TriggerResult } from "./triggers-core";
import { commandErrorMessage } from "../i18n/command-error";
import { pluralForm } from "../i18n/ui-locale";

/** A script of a vault, and for a run its input. */
interface ScriptOf {
  vault: string;
  script: string;
}

/** The key of an offered file. */
export function offeredKey({ script, file }: { script: string; file: string }): string {
  return `${script}\n${file}`;
}

const sameScript = (a: ScriptOf, b: ScriptOf) => a.vault === b.vault && a.script === b.script;

/**
 * The folder triggers of the agent scripts as the user sees them (ADR 0011 "Folder trigger"): the
 * triggered runs and their ends from the `script-trigger` event, and the files the core offers.
 * The engine runs in the core (#299). Desktop only.
 */
@Injectable({ providedIn: "root" })
export class ScriptTriggersService {
  private readonly commands = inject(CommandRegistry);
  private readonly messages = inject(HxMessageService);
  private readonly review = inject(ReviewService);
  private readonly scripts = inject(ScriptsService);
  private readonly settings = inject(SettingsService);
  private readonly shell = inject(ShellService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);

  readonly supported = scriptsSupported();

  private readonly runs = signal<readonly ScriptOf[]>([]);
  /** The failed runs the user has not opened. */
  private readonly unseen = signal<readonly ScriptOf[]>([]);
  private readonly results = signal<readonly (ScriptOf & { result: TriggerResult })[]>([]);
  /** The offered files of the open vault as the core lists them. */
  private readonly waiting = signal<readonly OfferedFile[]>([]);
  /** The keys of the files the user dismissed; the core keeps them until Nixe is closed. */
  private readonly dismissed = signal<ReadonlySet<string>>(new Set());

  /** The offered files the user has not dismissed. */
  readonly offered = computed(() =>
    this.waiting().filter((o) => !this.dismissed().has(offeredKey(o))),
  );
  /** The triggered runs of the open vault that go on. */
  readonly running = computed(() => this.named(this.runs()));
  /** The scripts of the open vault whose triggered run failed, until the user opens it. */
  readonly failures = computed(() => this.named(this.unseen()));
  /** Open while the list of the offered files is shown. */
  readonly dialogOpen = signal(false);
  /** True while chosen files are handed to the core. */
  readonly starting = signal(false);
  /** Why chosen files did not start. */
  readonly error = signal<string | null>(null);

  private loads = 0;
  /** The notice of the offered files that is showing. */
  private toast: number | null = null;

  constructor() {
    if (!this.supported) return;
    const destroyed = inject(DestroyRef);
    const removeCommand = this.commands.register({
      id: "show-offered-files",
      group: "Scripts",
      title: $localize`:@@scripts.command.showOffered:Show files offered by folder triggers`,
      when: () => this.offered().length > 0,
      run: () => this.openOffered(),
    });
    let stop: (() => void) | null = null;
    let gone = false;
    listen<ScriptTriggerEvent>(SCRIPT_TRIGGER_EVENT, (e) => this.onEvent(e.payload))
      .then((unlisten) => {
        if (gone) unlisten();
        else stop = unlisten;
      })
      .catch((err) => console.warn("folder trigger events unavailable", err));
    destroyed.onDestroy(() => {
      gone = true;
      stop?.();
      removeCommand();
    });
    effect(() => {
      this.workspace.vaultRoot();
      // The list belongs to the vault that was left.
      untracked(() => {
        ++this.loads;
        this.waiting.set([]);
        this.dismissed.set(new Set());
        this.error.set(null);
        this.close();
        this.removeNotice();
      });
    });
    // The core offers the new files when it starts to watch the vault.
    effect(() => {
      if (this.workspace.watched() > 0) untracked(() => void this.load());
    });
    // Whether a script triggers depends on these settings, which the core reads from the file.
    let first = true;
    effect(() => {
      this.settings.scriptTriggersEnabled();
      this.settings.reviewBranchPrefix();
      if (first) {
        first = false;
        return;
      }
      untracked(() => void this.settings.save().then(() => this.scripts.refresh()));
    });
  }

  /** The last triggered run of a script of the open vault since Nixe started. */
  lastResult(script: string): TriggerResult | null {
    const vault = this.workspace.vaultRoot();
    const found = this.results().find((r) => r.vault === vault && r.script === script);
    return found?.result ?? null;
  }

  private named(list: readonly ScriptOf[]): { script: string; name: string }[] {
    const vault = this.workspace.vaultRoot();
    return list
      .filter((r) => r.vault === vault)
      .map(({ script }) => ({ script, name: this.nameOf(script) }));
  }

  /** The name of a script of the list, else its file name. */
  nameOf(script: string): string {
    const listed = this.scripts.scripts().find((s) => s.file === script);
    return listed?.name ?? script.slice(script.lastIndexOf("/") + 1).replace(/\.md$/, "");
  }

  private onEvent(event: ScriptTriggerEvent): void {
    const vault = this.workspace.vaultRoot();
    const { script, state } = event;
    if (state === "offered") {
      // Offered again after it ran: a dismissal of before does not hide it.
      this.dismissed.update((set) => {
        const next = new Set(set);
        next.delete(offeredKey(event));
        return next;
      });
      void this.load();
      return;
    }
    if (state === "running") {
      if (vault === null) return;
      const run = { vault, script };
      this.runs.update((runs) => [...runs.filter((r) => !sameScript(r, run)), run]);
      return;
    }
    if (state !== "done" && state !== "failed") return;
    // A run that ends after the user switched the vault belongs to the vault it started in.
    const started = this.runs().find((r) => r.script === script);
    const at = started?.vault ?? vault;
    if (at === null) return;
    const of = { vault: at, script };
    this.runs.update((runs) => runs.filter((r) => !sameScript(r, of)));
    const result: TriggerResult = {
      state,
      file: event.file,
      reason: event.reason,
      branch: event.branch,
    };
    this.results.update((list) => [...list.filter((r) => !sameScript(r, of)), { ...of, result }]);
    if (state === "failed")
      this.unseen.update((list) => [...list.filter((r) => !sameScript(r, of)), of]);
    // A new review branch changes no file of the vault, so the review would not notice it.
    else if (event.branch !== null && at === vault) void this.review.refresh();
  }

  /** Reads the offered files of the open vault again and tells the user about new ones. */
  private async load(): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null) return;
    const request = ++this.loads;
    let list: OfferedFile[];
    try {
      list = await backend.scriptTriggerOffered();
    } catch (err) {
      console.warn("the offered files cannot be read", err);
      return;
    }
    if (request !== this.loads || vault !== this.workspace.vaultRoot()) return;
    const before = new Set(this.waiting().map(offeredKey));
    const present = new Set(list.map(offeredKey));
    this.waiting.set(list);
    this.dismissed.update((set) => new Set([...set].filter((key) => present.has(key))));
    if (this.offered().some((o) => !before.has(offeredKey(o)))) this.announce();
    else if (this.offered().length === 0) this.removeNotice();
  }

  /** A notice that does not block; one at a time, with the number of the files that wait. */
  private announce(): void {
    if (this.dialogOpen()) return;
    this.removeNotice();
    const count = this.offered().length;
    this.toast = this.messages.add({
      severity: "info",
      summary:
        pluralForm(count) === "one"
          ? $localize`:@@scripts.offered.notice.one:${count}:count: file waits for a folder trigger`
          : $localize`:@@scripts.offered.notice.other:${count}:count: files wait for a folder trigger`,
      sticky: true,
      action: {
        label: $localize`:@@scripts.offered.notice.show:Show files`,
        run: () => this.openOffered(),
      },
    });
  }

  private removeNotice(): void {
    if (this.toast !== null) this.messages.remove(this.toast);
    this.toast = null;
  }

  /** Opens the list of the offered files. */
  openOffered(): void {
    if (!this.supported) return;
    this.removeNotice();
    this.error.set(null);
    this.dialogOpen.set(true);
    void this.load();
  }

  close(): void {
    this.dialogOpen.set(false);
  }

  /** Hands the chosen files to the core, which queues their runs. */
  async run(files: readonly OfferedFile[]): Promise<void> {
    if (!this.supported || this.starting()) return;
    this.starting.set(true);
    this.error.set(null);
    const failed: string[] = [];
    for (const { script, file } of files) {
      try {
        await backend.scriptTriggerRunOffered(script, file);
      } catch (err) {
        failed.push(commandErrorMessage(err));
      }
    }
    await this.load();
    this.starting.set(false);
    if (failed.length > 0) this.error.set([...new Set(failed)].join("\n"));
    else if (this.offered().length === 0) this.close();
  }

  /** Takes files off the list without running them. */
  dismiss(files: readonly OfferedFile[]): void {
    this.dismissed.update((set) => new Set([...set, ...files.map(offeredKey)]));
    this.error.set(null);
    if (this.offered().length === 0) this.close();
  }

  /** Shows the Scripts view, which says why the run failed; the status bar forgets it. */
  openFailure(script: string): void {
    const vault = this.workspace.vaultRoot();
    if (vault === null) return;
    this.unseen.update((list) => list.filter((r) => !sameScript(r, { vault, script })));
    this.shell.show("scripts");
  }

  /** Opens the review of the branch of a finished run. */
  async openReview(branch: string): Promise<void> {
    await this.review.refresh();
    const found = this.review.branches().find((b) => b.name === branch);
    if (!found) {
      this.scripts.notice.set(
        $localize`:@@scripts.review.gone:The branch ${branch}:branch: is not waiting for review.`,
      );
      return;
    }
    this.shell.show("git");
    void this.review.view(found);
    this.tabs.openView("review");
  }
}
