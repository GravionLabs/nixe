/** The review of Git branches and the sync of the vault with its remote. The calls are wrapped by `backend.ts`. */

import { loggedInvoke as invoke } from "../log/logged-invoke";
import type { GitChange } from "./backend-git";

/** A branch that waits for review (#108). */
export interface ReviewBranch {
  /** Without the remote name: `claude/tidy-inbox`. */
  name: string;
  /** The tip commit; the revision for the changes and the "after" text. */
  tip: string;
  /** Only on a remote, not a local branch. */
  remote: boolean;
  author: string;
  /** Seconds since the epoch. */
  time: number;
  /** Commit messages the branch is ahead by, newest first. */
  messages: string[];
  ahead: number;
  notes: number;
}

/** The notes a branch changed against its merge base with HEAD. */
export interface ReviewChanges {
  /** The merge base: the "before" side of every note. */
  base: string;
  changes: GitChange[];
}

/** One block of changed lines of a note of a review branch (#109). */
export interface ReviewHunk {
  index: number;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** The lines of the merge base. */
  old: string;
  /** The lines of the branch. */
  new: string;
}

export interface HunkDecision {
  index: number;
  accept: boolean;
  /** The edited replacement; absent takes the lines of the branch. */
  text?: string;
}

export interface NoteDecision {
  path: string;
  /** For a note without hunks. */
  accepted: boolean;
  hunks: HunkDecision[];
  /** How a conflicting note ends. */
  resolve?: "mine" | "branch";
}

/** A note that cannot be merged cleanly: both versions (null = deleted). */
export interface ReviewConflict {
  path: string;
  mine: string | null;
  branch: string | null;
}

export interface ReviewOutcome {
  commit: string | null;
  applied: string[];
  /** Those of `applied` that Git LFS tracks: written, but in no commit (#1854). */
  leftOut?: string[];
  conflicts: ReviewConflict[];
  branchDeleted: boolean;
  warning: string | null;
}

/** What one sync did. */
export interface SyncReport {
  committed: boolean;
  pulled: boolean;
  pushed: boolean;
  /** HEAD before the pull when it brought changes: where "what changed since the sync" starts. */
  pulledFrom?: string | null;
  /** Vault-relative notes that both sides changed; each kept both versions. */
  conflicts: string[];
  /** Changed files of Git LFS that no commit holds; the user commits them with Git (#1854). */
  leftOut?: string[];
  /** What an interrupted earlier sync had left broken and this one repaired first (#1591). */
  repaired?: SyncRepair[];
}

/** A repair of `SyncReport.repaired`: an unfinished rebase, a detached HEAD. */
export type SyncRepair = "interrupted-rebase" | "detached-head";

/** A note changed on two sides: the original holds the remote text, the copy the local text. */
export interface ConflictPair {
  original: string;
  copy: string;
}

export const reviewBackend = {
  /** Branches named with `prefix` that are ahead of the working branch, newest first. */
  gitReviewBranches: (prefix: string) => invoke<ReviewBranch[]>("git_review_branches", { prefix }),
  /** The notes the branch tip `rev` changed against the merge base with HEAD. */
  gitReviewChanges: (rev: string) => invoke<ReviewChanges>("git_review_changes", { rev }),
  /** The hunks of one note of the branch tip against the merge base. */
  gitReviewHunks: (tip: string, path: string) =>
    invoke<ReviewHunk[]>("git_review_hunks", { tip, path }),
  /**
   * Commits the accepted changes onto the working branch and, with `deleteBranch`, deletes the
   * branch locally and on the remote. Conflicts come back in the outcome; nothing is changed then.
   */
  gitReviewFinish: (
    branch: string,
    tip: string,
    decisions: NoteDecision[],
    deleteBranch: boolean,
    name: string | null,
    email: string | null,
  ) =>
    invoke<ReviewOutcome>("git_review_finish", {
      branch,
      tip,
      decisions,
      deleteBranch,
      name,
      email,
    }),
  /** The saved, unfinished decisions of a branch (text); null when there are none. */
  gitReviewStateLoad: (branch: string) =>
    invoke<string | null>("git_review_state_load", { branch }),
  /** Saves the decisions of a branch; null removes them. */
  gitReviewStateSave: (branch: string, content: string | null) =>
    invoke<void>("git_review_state_save", { branch, content }),
  /**
   * Sync: commits open changes, fetches, rebases the local commits onto the remote branch and
   * pushes. A conflict never stops it: the remote text stays in the note and the local text goes
   * to `Note (conflict <date> <device>).md` (see `SyncReport.conflicts`). A missing or rejected token
   * rejects with `auth-required:<host>` / `auth-failed:<host>`.
   */
  gitVaultSync: (name: string | null, email: string | null) =>
    invoke<SyncReport>("git_vault_sync", { name, email }),
  /** The conflict pair a note belongs to (as the original or the copy); null for other notes. */
  conflictPair: (path: string) => invoke<ConflictPair | null>("conflict_pair", { path }),
  /**
   * Keeps the text of this note (`this`) or of the other half of the pair (`other`): the original
   * gets that text and the copy moves to `.trash/`. Returns the path of the original.
   */
  resolveConflict: (path: string, keep: "this" | "other") =>
    invoke<string>("resolve_conflict", { path, keep }),
};
