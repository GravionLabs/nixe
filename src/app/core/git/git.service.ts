import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import { listen } from "@tauri-apps/api/event";

import type { GitStatus, RepoSize, SyncReport } from "../file/backend";
import { GIT_PROVIDER_CODE_EVENT, backend } from "../file/backend";
import type { SignInCode } from "../file/backend-git";
import {
  commandErrorMessage,
  commandErrorOf,
  errorDetail,
  type CommandError,
} from "../i18n/command-error";
import { pluralForm } from "../i18n/ui-locale";
import { IndexService } from "../index/index.service";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";

/** Remotes are GitHub over HTTPS; the token is keyed by this host. */
export const GIT_HOST = "github.com";

/** How long the result of a sign-in stays visible. */
const GH_NOTICE_MS = 6000;

/** The backend wants a token: none is stored (`required`) or the server refused it (`failed`). */
export interface TokenPrompt {
  reason: "required" | "failed";
  /** The host that wants the token (`github.com` or the Enterprise host). */
  host: string;
}

export interface SyncState {
  phase: "idle" | "syncing" | "done" | "error";
  message: string;
  /** The text of the backend behind a failure; the panel keeps it reachable. */
  detail?: string;
}

/** What a failed sync means and what to do, in plain words. The raw text goes to `detail`. */
export function explainSyncError(error: unknown): string {
  switch (commandErrorOf(error)?.code) {
    case "auth-required":
    case "auth-failed":
      return $localize`:@@sync.explain.auth:GitHub needs a valid access token. Add one in the sync settings.`;
    case "conflict":
      return $localize`:@@sync.explain.conflict:Some notes were changed in two places and could not be joined. Nothing is lost; try again.`;
    case "unfinished-merge":
    case "lfs-blocked":
    case "proxy-failed":
      return commandErrorMessage(error);
    case "no-author":
      return $localize`:@@sync.explain.noAuthor:Your name and email are missing. Add them under Author in the sync settings.`;
    case "network":
      return $localize`:@@sync.explain.network:The server could not be reached. Check your connection and try again.`;
    case "no-remote":
      return $localize`:@@sync.explain.noRemote:This vault has no place to send versions to yet. Connect it first.`;
    default:
      return $localize`:@@sync.explain.generic:Syncing did not work. Your notes are safe on this computer; try again later.`;
  }
}

/** The token prompt a failed remote operation asks for, or null for any other error. */
function tokenPromptOf(error: unknown): TokenPrompt | null {
  const e: CommandError | null = commandErrorOf(error);
  if (e?.code !== "auth-required" && e?.code !== "auth-failed") return null;
  return {
    reason: e.code === "auth-failed" ? "failed" : "required",
    host: e.params["host"] ?? "",
  };
}

/** A readable line for what a sync did. */
export function describeSync(report: SyncReport): string {
  const parts = [
    report.committed
      ? $localize`:Part of the sync result "Synced (saved, received, sent)" - own changes were saved as a version@@sync.did.saved:saved`
      : "",
    report.pulled
      ? $localize`:Part of the sync result "Synced (saved, received, sent)" - versions of others were received@@sync.did.received:received`
      : "",
    report.pushed
      ? $localize`:Part of the sync result "Synced (saved, received, sent)" - own versions were sent@@sync.did.sent:sent`
      : "",
  ].filter(Boolean);
  const n = report.conflicts?.length ?? 0;
  const synced = parts.length
    ? $localize`:@@sync.done.parts:Synced (${parts.join(", ")}:parts:)`
    : $localize`:@@sync.done.nothing:Everything is synced`;
  const repairs = (report.repaired ?? []).map((repair) =>
    repair === "interrupted-rebase"
      ? $localize`:Part of the sync result "Synced; repaired first ..." - an earlier sync was cut off (app suspended) in the middle; its leftovers were cleaned up, no note was lost@@sync.repaired.interruptedRebase:the interrupted last sync was cleaned up`
      : $localize`:Part of the sync result "Synced; repaired first ..." - the vault's Git repository was on no branch (detached HEAD) and was put back on its branch with all versions@@sync.repaired.detachedHead:the versions on no branch were put back on the branch`,
  );
  const text = repairs.length
    ? $localize`:@@sync.done.repaired:${synced}:done:; repaired first: ${repairs.join("; ")}:repairs:`
    : synced;
  const whole = report.leftOut?.length
    ? $localize`:@@sync.done.leftOut:${text}:done:; not saved, commit with Git (Git LFS): ${report.leftOut.join(", ")}:files:`
    : text;
  if (n === 0) return whole;
  return pluralForm(n) === "one"
    ? $localize`:@@sync.done.conflicts.one:${whole}:done:; ${n}:count: note changed on both sides, both versions kept`
    : $localize`:@@sync.done.conflicts.other:${whole}:done:; ${n}:count: notes changed on both sides, both versions kept`;
}

/** Git state of the vault. `status` stays null for a vault without a repository: no Git UI then. */
@Injectable({ providedIn: "root" })
export class GitService {
  private readonly workspace = inject(WorkspaceService);
  private readonly index = inject(IndexService);
  private readonly settings = inject(SettingsService);

  readonly status = signal<GitStatus | null>(null);
  readonly committing = signal(false);
  /** The standard `.gitignore` entries the vault lacks; empty when covered or dismissed (#443). */
  readonly missingIgnores = signal<string[]>([]);
  /** `.git` above the size limit of the settings, with the largest attachments; null when within it (#760). */
  readonly largeRepo = signal<RepoSize | null>(null);
  /** Whether a token is stored for `GIT_HOST`. The token itself is never read into the frontend. */
  readonly tokenStored = signal(false);
  /** Whether a sign-in is possible (`gh` or the device flow); the sign-in button shows only then. */
  readonly ghAvailable = signal(false);
  /** The one-time code of a running web login; null when none runs. */
  readonly ghCode = signal<SignInCode | null>(null);
  /** True while a sign-in runs. */
  readonly ghSigningIn = signal(false);
  /** Why the last sign-in did not work; empty after a success or a cancel. */
  readonly ghError = signal("");
  /** The result of the last sign-in, shown for a few seconds; empty otherwise. */
  readonly ghNotice = signal("");
  private ghNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Hosts that can be signed in to: github.com and the configured Enterprise host. */
  readonly hosts = computed(() => {
    const extra = this.settings.gitEnterpriseHost().trim().toLowerCase();
    return extra && extra !== GIT_HOST ? [GIT_HOST, extra] : [GIT_HOST];
  });
  /** Set while a remote operation waits for a token. */
  readonly tokenPrompt = signal<TokenPrompt | null>(null);
  /** Progress and result of the last sync, for the status bar. */
  readonly syncState = signal<SyncState>({ phase: "idle", message: "" });
  /** When the last sync of this session succeeded (ms since the epoch); null before one. */
  readonly lastSynced = signal<number | null>(null);
  /** The last pull that brought changes: the commit HEAD was at before it. A new object per pull. */
  readonly lastPull = signal<{ from: string } | null>(null);
  /** Changed notes the user took out of the next save; everything else is in it. */
  private readonly unchecked = signal<ReadonlySet<string>>(new Set());
  /** The notes the next save contains: the checked ones of the change list. */
  readonly selected = computed(() =>
    (this.status()?.changes ?? []).map((c) => c.path).filter((p) => !this.unchecked().has(p)),
  );
  /** The tick of the section header: every change, none, or some of them. */
  readonly selection = computed<"all" | "none" | "some">(() => {
    const total = this.status()?.changes.length ?? 0;
    const n = this.selected().length;
    return n === total ? "all" : n === 0 ? "none" : "some";
  });
  private request = 0;
  /** The last sync error that was shown; an automatic sync does not show it again. */
  private lastError: string | null = null;
  private promptResult: ((token: string | null) => void) | null = null;

  /** True when the vault is a Git repository. */
  readonly available = computed(
    () => this.workspace.vaultRoot() !== null && this.status() !== null,
  );

  constructor() {
    // The vault changed on disk (or another vault was opened): read the state again.
    effect(() => {
      this.workspace.vaultRoot();
      this.index.revision();
      untracked(() => void this.refresh());
    });
    // The backend sends a token only to github.com and the configured Enterprise host.
    effect(() => {
      const extra = this.hosts().slice(1);
      const clientId = this.settings.gitEnterpriseClientId().trim();
      untracked(() => void this.sendHosts(extra, clientId));
    });
    void this.refreshToken();
    void this.refreshGh();
  }

  private async sendHosts(extra: string[], clientId: string): Promise<void> {
    try {
      await backend.gitSetHosts(extra, clientId);
    } catch {
      // Without the list the backend allows github.com only.
    }
  }

  async refreshGh(): Promise<void> {
    try {
      this.ghAvailable.set((await backend.gitProviderAvailable()) === true);
    } catch {
      this.ghAvailable.set(false);
    }
  }

  /**
   * Signs in through the GitHub CLI or the device flow. The backend stores the token in the keychain; this side
   * only learns that it worked. Answers a waiting prompt. `cancelled` is no error.
   */
  async signInWithGh(host: string = this.tokenPrompt()?.host ?? GIT_HOST): Promise<void> {
    if (this.ghSigningIn()) return;
    this.ghSigningIn.set(true);
    this.ghError.set("");
    this.showGhNotice("");
    this.ghCode.set(null);
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<SignInCode>(GIT_PROVIDER_CODE_EVENT, (e) =>
        this.ghCode.set(e.payload),
      );
    } catch {
      // Without events the code is not shown; the login itself still works in the browser.
    }
    try {
      const outcome = await backend.gitProviderLogin(host);
      await this.refreshToken();
      this.showGhNotice(
        outcome === "taken-over"
          ? $localize`:Notice after the sign-in with the GitHub CLI reused its token; the host is a name like github.com@@git.gh.takenOver:Signed in with the GitHub CLI: the token of gh was taken over for ${host}:host:.`
          : $localize`:Notice after a sign-in; the host is a name like github.com@@git.gh.signedIn:Signed in to ${host}:host:.`,
      );
      this.answerPrompt("");
    } catch (err) {
      if (errorDetail(err) !== "cancelled") this.ghError.set(commandErrorMessage(err));
      // The token typed instead must go to this host: without a prompt it is stored for github.com.
      if (commandErrorOf(err)?.code === "client-id-missing" && this.tokenPrompt()?.host !== host) {
        this.cancelTokenPrompt();
        this.tokenPrompt.set({ reason: "required", host });
      }
    } finally {
      unlisten?.();
      this.ghCode.set(null);
      this.ghSigningIn.set(false);
    }
  }

  private showGhNotice(text: string): void {
    clearTimeout(this.ghNoticeTimer);
    this.ghNotice.set(text);
    if (text) this.ghNoticeTimer = setTimeout(() => this.ghNotice.set(""), GH_NOTICE_MS);
  }

  /** Gives up the running sign-in; nothing is stored. */
  async cancelGhSignIn(): Promise<void> {
    await backend.gitProviderCancel().catch(() => undefined);
  }

  async refreshToken(): Promise<void> {
    try {
      this.tokenStored.set(await backend.gitTokenStatus(GIT_HOST));
    } catch {
      this.tokenStored.set(false);
    }
  }

  /** Stores or replaces the token. Answers a waiting prompt. */
  async saveToken(token: string): Promise<void> {
    const value = token.trim();
    if (!value)
      throw new Error(
        $localize`:Error when the user saves an empty access token@@git.token.empty:the token is empty`,
      );
    // A prompt of the Enterprise host stores the token under that host.
    const host = this.tokenPrompt()?.host ?? GIT_HOST;
    await backend.gitTokenSet(host, value);
    if (host === GIT_HOST) this.tokenStored.set(true);
    this.answerPrompt(value);
  }

  async deleteToken(): Promise<void> {
    await backend.gitTokenDelete(GIT_HOST);
    this.tokenStored.set(false);
  }

  /** Dismisses the prompt; the waiting operation fails with its original error. */
  cancelTokenPrompt(): void {
    this.answerPrompt(null);
  }

  private answerPrompt(token: string | null): void {
    const answer = this.promptResult;
    this.promptResult = null;
    this.tokenPrompt.set(null);
    answer?.(token);
  }

  /**
   * Runs a remote operation. When the backend reports a missing or rejected token, asks for
   * one and runs the operation again with it (asks again if that one is rejected too).
   */
  async runRemote<T>(operation: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await operation();
      } catch (err) {
        const prompt = tokenPromptOf(err);
        if (!prompt) throw err;
        // The backend deleted a rejected token (#1492): the settings show it as gone.
        if (prompt.reason === "failed") void this.refreshToken();
        this.cancelTokenPrompt();
        this.tokenPrompt.set(prompt);
        const token = await new Promise<string | null>((resolve) => (this.promptResult = resolve));
        if (token === null) throw err;
      }
    }
  }

  /** A newer call wins over an older one still running. */
  async refresh(): Promise<void> {
    const request = ++this.request;
    if (this.workspace.vaultRoot() === null) {
      this.status.set(null);
      this.missingIgnores.set([]);
      this.largeRepo.set(null);
      this.sizeCheckedRoot = null;
      return;
    }
    let status: GitStatus | null;
    try {
      status = await backend.gitVaultStatus();
    } catch {
      status = null;
    }
    if (request !== this.request) return;
    // An unchanged status keeps its object, so nothing downstream reloads (#289).
    if (JSON.stringify(status) !== JSON.stringify(this.status())) this.status.set(status);
    this.forgetGone();
    await this.refreshIgnores(request, status !== null);
    await this.refreshSize(request, status !== null);
  }

  private lastSizeCheck = 0;
  private sizeCheckedRoot: string | null = null;

  /** Reads the size of `.git` at most once in five minutes; read only, nothing is changed. */
  private async refreshSize(request: number, isRepo: boolean): Promise<void> {
    if (!isRepo) {
      this.largeRepo.set(null);
      return;
    }
    const root = this.workspace.vaultRoot();
    const now = Date.now();
    if (root === this.sizeCheckedRoot && now - this.lastSizeCheck < 5 * 60_000) return;
    // Another vault must not show the size or files of the previous one.
    if (root !== this.sizeCheckedRoot) this.largeRepo.set(null);
    this.sizeCheckedRoot = root;
    this.lastSizeCheck = now;
    const limitMb = this.settings.gitSizeLimitMb();
    let size: RepoSize | null = null;
    try {
      size = await backend.gitRepoSize(limitMb);
    } catch {
      size = null;
    }
    if (request !== this.request) return;
    this.largeRepo.set(size && size.gitBytes > limitMb * 1024 * 1024 ? size : null);
  }

  private async refreshIgnores(request: number, isRepo: boolean): Promise<void> {
    let missing: string[] = [];
    if (isRepo) {
      try {
        missing = (await backend.gitGitignoreMissing()) ?? [];
      } catch {
        missing = [];
      }
    }
    if (request !== this.request) return;
    if (missing.join("\n") !== this.missingIgnores().join("\n")) this.missingIgnores.set(missing);
  }

  /** Adds the missing entries to the `.gitignore` and reads the state again. */
  async addMissingIgnores(): Promise<void> {
    await backend.gitGitignoreAdd();
    await this.refresh();
  }

  /** Hides the `.gitignore` hint for this vault. */
  async dismissIgnoreHint(): Promise<void> {
    await backend.gitGitignoreDismiss();
    this.missingIgnores.set([]);
  }

  /** Whether a change is part of the next save. */
  isChecked(path: string): boolean {
    return !this.unchecked().has(path);
  }

  /** Checks or unchecks a change; the two halves of a rename go together. */
  toggle(path: string): void {
    const change = this.status()?.changes.find((c) => c.path === path);
    const paths = change?.pair ? [path, change.pair] : [path];
    const next = new Set(this.unchecked());
    const check = next.has(path);
    for (const p of paths) {
      if (check) next.delete(p);
      else next.add(p);
    }
    this.unchecked.set(next);
  }

  /** Checks or unchecks every change. */
  setAll(checked: boolean): void {
    this.unchecked.set(
      checked ? new Set() : new Set((this.status()?.changes ?? []).map((c) => c.path)),
    );
  }

  /** A note that is no longer a change has no choice to keep: it comes back checked. */
  private forgetGone(): void {
    const status = this.status();
    if (!status) {
      if (this.unchecked().size > 0) this.unchecked.set(new Set());
      return;
    }
    const paths = new Set(status.changes.map((c) => c.path));
    const kept = [...this.unchecked()].filter((p) => paths.has(p));
    if (kept.length !== this.unchecked().size) this.unchecked.set(new Set(kept));
  }

  /**
   * Commits the checked changes, or all of them when none was taken out. An empty message gives
   * the default of the backend. Throws the error message of the backend (for example "nothing
   * to commit").
   */
  async commit(message: string): Promise<void> {
    const partial = this.selection() === "some";
    if (this.selection() === "none" && (this.status()?.changes.length ?? 0) > 0) {
      throw new Error(
        $localize`:Error when saving a version while every change is unchecked@@git.commit.noneChosen:no notes are chosen`,
      );
    }
    this.committing.set(true);
    try {
      await backend.gitVaultCommit(
        message.trim() || null,
        this.settings.gitAuthorName().trim() || null,
        this.settings.gitAuthorEmail().trim() || null,
        partial ? this.selected() : null,
      );
    } finally {
      this.committing.set(false);
      await this.refresh();
    }
  }

  /**
   * Saves the checked changes with the message (empty: the automatic one), then syncs when the
   * vault has a remote. A save of only some notes does not sync: a sync saves everything that is
   * open. Throws when saving fails; a failed sync shows in `syncState`.
   */
  async saveAndSync(message: string): Promise<void> {
    const status = this.status();
    const partial = this.selection() === "some";
    // With only LFS files changed there is nothing to save, but the sync still runs and names them.
    const onlyLfs = !partial && status?.hasRemote && status.changes.every((c) => c.lfs);
    if (status && status.changes.length > 0 && !onlyLfs) await this.commit(message);
    if (!partial && this.status()?.hasRemote) await this.sync();
  }

  /**
   * Brings the vault in line with the remote: commits open changes, rebases onto the remote
   * branch and pushes. Progress and result are in `syncState`; never throws. The backend
   * leaves the repository clean on every failure. The index and the open note follow the
   * pulled files through the watcher.
   *
   * An automatic sync (`auto`) never asks for a token and shows an error only when it differs
   * from the one already shown, so a failing remote does not repeat on every interval.
   */
  async sync(options: { auto?: boolean } = {}): Promise<void> {
    if (!this.available() || this.syncState().phase === "syncing") return;
    const auto = options.auto === true;
    const before = this.syncState();
    this.syncState.set({ phase: "syncing", message: $localize`:@@sync.syncing:Syncing…` });
    const call = () =>
      backend.gitVaultSync(
        this.settings.gitAuthorName().trim() || null,
        this.settings.gitAuthorEmail().trim() || null,
      );
    try {
      const report = await (auto ? call() : this.runRemote(call));
      this.lastError = null;
      if (report.pulled && report.pulledFrom) this.lastPull.set({ from: report.pulledFrom });
      this.lastSynced.set(Date.now());
      this.syncState.set({ phase: "done", message: describeSync(report) });
    } catch (err) {
      const text = errorDetail(err);
      const message = $localize`:@@sync.failed:Sync failed: ${explainSyncError(err)}:reason:`;
      if (auto && text === this.lastError) this.syncState.set(before);
      else this.syncState.set({ phase: "error", message, detail: text });
      this.lastError = text;
    } finally {
      await this.refresh();
    }
  }
}
