/** The Git history, the commits, the Git providers and the clone of a vault. The calls are wrapped by `backend.ts`. */

import { loggedInvoke as invoke } from "../log/logged-invoke";

export interface GitChange {
  /** Vault-relative path. */
  path: string;
  /** `conflicted`: an unfinished merge, cherry-pick or revert left it; only the status sets it. */
  kind: "added" | "modified" | "deleted" | "conflicted";
  /** A new note Git does not track yet; only the working-tree status sets it. */
  untracked?: boolean;
  /** A changed file of Git LFS that a save leaves out; only the working-tree status sets it. */
  lfs?: boolean;
  /** The other half of a rename or move: the new path on the deleted note, the old on the added. */
  pair?: string;
}

export interface RepoSize {
  gitBytes: number;
  largest: { path: string; size: number }[];
}

export interface GitStatus {
  /** Null on a detached HEAD. */
  branch: string | null;
  changes: GitChange[];
  ahead: number;
  behind: number;
  /** Whether the repository has a remote to sync with. */
  hasRemote: boolean;
}

/** One commit of the vault log. */
export interface VaultCommit {
  id: string;
  author: string;
  /** Seconds since the epoch. */
  time: number;
  message: string;
}

/** One commit that touched a note. */
export interface HistoryEntry {
  id: string;
  author: string;
  /** Seconds since the epoch. */
  time: number;
  message: string;
  /** The note's path in this commit (differs after a rename). */
  path: string;
  parent: string | null;
  /** The note's path in the parent commit. */
  parentPath: string;
  /** The kind of vault operation (`rename`, `move`, `delete`, `merge`, `extract`) that wrote the commit. */
  operation: string | null;
}

/** The Git author of the settings, used when the Git config names none. */
export interface GitAuthor {
  name: string | null;
  email: string | null;
}

/** A vault operation that one Git commit holds (#241). */
export interface VaultOperation {
  id: string;
  kind: string;
  /** First line of the commit message, e.g. `rename: A -> B, links in 9 notes`. */
  message: string;
}

/** The result of an operation and the commit it made; `null` when there is nothing to undo. */
export interface Done<T> {
  value: T;
  operation: VaultOperation | null;
}

/** A note that a recent commit deleted. */
export interface DeletedNote {
  path: string;
  /** The commit that deleted it. */
  id: string;
  /** The parent of that commit: the last version of the note. */
  parent: string;
  author: string;
  time: number;
  message: string;
}

/** A note that a recent commit added or changed. */
export interface RecentNote {
  path: string;
  id: string;
  author: string;
  time: number;
  message: string;
}

/** Emitted with a `SignInCode` while the sign-in waits for the browser. */
export const GIT_PROVIDER_CODE_EVENT = "git-provider-code";

/** The one-time code of a sign-in and whether the backend put it on the clipboard (#2198). */
export interface SignInCode {
  code: string;
  copied: boolean;
}

/** Emitted with a `CloneProgress` while a vault is cloned. */
export const CLONE_PROGRESS_EVENT = "git-clone-progress";

export interface CloneProgress {
  received: number;
  total: number;
}

export const gitBackend = {
  /** The last vault operation that is not undone yet; null without Git (#241). */
  lastVaultOperation: () => invoke<VaultOperation | null>("last_vault_operation"),
  /**
   * Reverts the last vault operation as a new commit; rejects when it conflicts with later changes,
   * and, with `id`, when the operation of that commit is no longer the last one.
   */
  undoVaultOperation: (author?: GitAuthor, id?: string) =>
    invoke<VaultOperation>("undo_vault_operation", { id: id ?? null, ...author }),
  /**
   * Puts the version of `from` at `revision` into the note `path` as one operation commit (#324);
   * the current state is committed first and `undoVaultOperation` brings it back.
   */
  gitRestoreNote: (path: string, from: string, revision: string, author?: GitAuthor) =>
    invoke<VaultOperation>("git_restore_note", { path, from, revision, ...author }),
  /**
   * Takes the changes of one note back (#319): the saved version returns, a new note is removed.
   * One vault operation, so `undoVaultOperation` brings the discarded state back.
   */
  gitDiscardNote: (path: string, author?: GitAuthor) =>
    invoke<VaultOperation>("git_discard_note", { path, ...author }),
  /** Commits the open changes before an operation; false when the vault is no Git repository. */
  gitCheckpoint: (reason: string, author?: GitAuthor) =>
    invoke<boolean>("git_checkpoint", { reason, ...author }),
  /**
   * Commits the notes at `paths` as one operation of `kind`, so `undoVaultOperation` takes it
   * back; the other open changes stay open. Nothing happens without Git.
   */
  gitCommitOperation: (kind: string, summary: string, paths: string[], author?: GitAuthor) =>
    invoke<VaultOperation | null>("git_commit_operation", { kind, summary, paths, ...author }),
  /** Git state of the vault; null when the vault is not a Git repository. */
  gitVaultStatus: () => invoke<GitStatus | null>("git_vault_status"),
  /** Size of `.git` and, above `limitMb`, the largest attachments; null without Git (#760). */
  gitRepoSize: (limitMb: number) => invoke<RepoSize | null>("git_repo_size", { limitMb }),
  /** The standard `.gitignore` entries the vault lacks (empty once dismissed); null without Git. */
  gitGitignoreMissing: () => invoke<string[] | null>("git_gitignore_missing"),
  /** Appends the missing entries under `# Nixe`; resolves with the lines it added. */
  gitGitignoreAdd: () => invoke<string[]>("git_gitignore_add"),
  /** Hides the `.gitignore` hint for this vault (kept in `.nixe/local/`). */
  gitGitignoreDismiss: () => invoke<void>("git_gitignore_dismiss"),
  /** Commits that touched a vault-relative note, newest first, following renames; `offset`/`limit` page. */
  gitNoteHistory: (path: string, offset: number, limit: number) =>
    invoke<HistoryEntry[]>("git_note_history", { path, offset, limit }),
  /** A note at a commit (empty when it did not exist there), or the file on disk for `rev: null`. */
  gitNoteVersion: (path: string, rev: string | null) =>
    invoke<string>("git_note_version", { path, rev }),
  /** Notes deleted by the last `commits` commits and not present now, newest first. */
  /** The notes (added, modified, deleted) that differ between the commit `from` and `to` (default HEAD). */
  gitChangesBetween: (from: string, to: string | null = null) =>
    invoke<GitChange[]>("git_changes_between", { from, to }),
  /** The newest commit at or before `time` (seconds since the epoch); null when the history starts later. */
  gitRevAt: (time: number) => invoke<string | null>("git_rev_at", { time }),
  /** The commits of the vault, newest first; `offset`/`limit` page. */
  gitVaultLog: (offset: number, limit: number) =>
    invoke<VaultCommit[]>("git_vault_log", { offset, limit }),
  gitDeletedNotes: (commits: number) => invoke<DeletedNote[]>("git_deleted_notes", { commits }),
  /** Notes the last `commits` commits added or changed and that exist now, newest first, at most `limit`. */
  gitRecentNotes: (commits: number, limit: number) =>
    invoke<RecentNote[]>("git_recent_notes", { commits, limit }),
  /**
   * Stages everything and commits; returns the commit id. An empty `message` gives
   * `vault backup: <timestamp>`; `name` and `email` are used when the Git config has no author.
   */
  gitVaultCommit: (
    message: string | null,
    name: string | null,
    email: string | null,
    paths: string[] | null = null,
  ) => invoke<string>("git_vault_commit", { message, name, email, paths }),
  /** Whether an access token is stored in the OS keychain for the remote host. The token is never returned. */
  gitTokenStatus: (host: string) => invoke<boolean>("git_token_status", { host }),
  /** Stores or replaces the token of a remote host in the OS keychain. */
  gitTokenSet: (host: string, token: string) => invoke<void>("git_token_set", { host, token }),
  gitTokenDelete: (host: string) => invoke<void>("git_token_delete", { host }),
  /**
   * Tells the backend which hosts besides github.com may receive a token (GitHub Enterprise Server)
   * and the OAuth client id of that server (empty when none is set).
   */
  gitSetHosts: (hosts: string[], clientId: string) =>
    invoke<void>("git_set_hosts", { hosts, clientId }),
  /** Whether a sign-in is possible: always in the app, never in the demo. */
  gitProviderAvailable: () => invoke<boolean>("git_provider_available"),
  /**
   * Signs in through `gh`, or the OAuth device flow where `gh` is missing, and stores the token in
   * the keychain; the token never reaches the webview. A web login shows its one-time code as `GIT_PROVIDER_CODE_EVENT`. Rejects with
   * a command error (`cancelled`, `client-id-missing`, `sign-in-expired`, `sign-in-denied`, …).
   */
  gitProviderLogin: (host: string) =>
    invoke<"taken-over" | "logged-in">("git_provider_login", { host }),
  /** Gives up the running web login. */
  gitProviderCancel: () => invoke<void>("git_provider_cancel"),
  /**
   * Clones a GitHub HTTPS url into `<parent>/<repository name>` and returns that folder; on iOS
   * `parent` is null and the core clones into the Documents folder of the app. Progress comes
   * as `CLONE_PROGRESS_EVENT`. A failed or cancelled clone removes the folder it created. A missing or
   * rejected token rejects with `auth-required:<host>` / `auth-failed:<host>`, a cancel with `cancelled`.
   */
  gitCloneVault: (url: string, parent: string | null) =>
    invoke<string>("git_clone_vault", { url, parent }),
  /** Stops the running clone. */
  gitCloneCancel: () => invoke<void>("git_clone_cancel"),
};
