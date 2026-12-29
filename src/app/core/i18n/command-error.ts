/**
 * The error of a Rust command that carries a code (#333): `{ code, params, detail }`. Git, sync,
 * the file operations and the bases raise their errors with the code (#1676); the other modules
 * word theirs in English and `CommandError` in `src-tauri/src/command_error.rs` turns them into a
 * code at the edge of a command. This file turns the code into a message of the language of the
 * app. `detail` is the raw English text, for the log.
 */

/** The codes of `src-tauri/src/command_error.rs`. A spec fails when one has no message. */
export const COMMAND_ERROR_CODES = [
  "no-vault",
  "not-a-repository",
  "no-remote",
  "auth-required",
  "auth-failed",
  "push-rejected",
  "network",
  "proxy-failed",
  "conflict",
  "unfinished-merge",
  "not-last-operation",
  "nothing-to-save",
  "lfs-file",
  "lfs-blocked",
  "no-author",
  "cancelled",
  "invalid-url",
  "target-missing",
  "already-exists",
  "repository-missing",
  "token-empty",
  "client-id-missing",
  "sign-in-expired",
  "sign-in-denied",
  "not-found",
  "no-permission",
  "outside-vault",
  "invalid-name",
  "read-failed",
  "write-failed",
  "vault-busy",
  "repair-failed",
  "not-chosen",
  "not-openable",
  "base",
  "search-too-long",
  "invalid-search",
  "unknown",
] as const;

export type CommandErrorCode = (typeof COMMAND_ERROR_CODES)[number];

export interface CommandError {
  code: CommandErrorCode;
  params: Record<string, string>;
  /** The raw English text of the core. */
  detail: string;
}

type Params = Record<string, string>;

/** One message per code; the type makes a missing code a compile error. */
const MESSAGES: Record<CommandErrorCode, (params: Params, detail: string) => string> = {
  "no-vault": () => $localize`:@@error.noVault:No vault is open`,
  "not-a-repository": () => $localize`:@@error.notARepository:The vault is not a Git repository`,
  "no-remote": () => $localize`:@@error.noRemote:The vault has no remote to sync with`,
  "auth-required": (p) =>
    $localize`:@@error.authRequired:An access token is needed for ${p["host"] ?? ""}:host:`,
  "auth-failed": (p) =>
    $localize`:@@error.authFailed:${p["host"] ?? ""}:host: did not accept the access token`,
  "push-rejected": (p) =>
    $localize`:Error of a sync; ref is a Git ref like refs/heads/main, reason is the server's English text@@error.pushRejected:The server refused the push of ${p["ref"] ?? ""}:ref:: ${p["message"] ?? ""}:reason:`,
  network: () => $localize`:@@error.network:The server could not be reached`,
  "proxy-failed": (p) =>
    $localize`:Error of a clone or sync; proxy is the address of an HTTP proxy@@error.proxyFailed:The proxy ${p["proxy"] ?? ""}:proxy: did not let the connection through`,
  conflict: () =>
    $localize`:@@error.conflict:Notes were changed in two places and could not be joined`,
  "unfinished-merge": () =>
    $localize`:@@error.unfinishedMerge:A merge, cherry-pick or revert is not finished. Finish or abort it in the terminal, then try again.`,
  "not-last-operation": () =>
    $localize`:@@error.notLastOperation:This is no longer the last operation, nothing was undone`,
  "nothing-to-save": (p) =>
    p["lfs"]
      ? $localize`:@@error.nothingToSaveLfs:Nothing to save. Git LFS tracks these changed files, commit them with Git: ${p["lfs"]}:files:`
      : $localize`:@@error.nothingToSave:Nothing to save`,
  "lfs-file": (p) =>
    $localize`:@@error.lfsFile:Git LFS tracks ${p["path"] ?? ""}:path:. Discard or restore it with Git.`,
  "lfs-blocked": (p) =>
    $localize`:Error of a sync; files is a list of file paths@@error.lfsBlocked:The server changed files of Git LFS that you changed too: ${p["files"] ?? ""}:files:. Commit them with Git, then sync again.`,
  "no-author": () => $localize`:@@error.noAuthor:The name and email of the author are missing`,
  cancelled: () => $localize`:@@error.cancelled:Cancelled`,
  "invalid-url": () =>
    $localize`:@@error.invalidUrl:Only https URLs of GitHub or a configured host, without credentials, are supported`,
  "target-missing": () => $localize`:@@error.targetMissing:The target folder does not exist`,
  "already-exists": (p) =>
    $localize`:@@error.alreadyExists:${p["path"] ?? ""}:path: already exists`,
  "repository-missing": () =>
    $localize`:@@error.repositoryMissing:The repository was not found, or your account has no access to it. Check the URL and your sign-in.`,
  "token-empty": () => $localize`:@@error.tokenEmpty:The access token is empty`,
  "client-id-missing": (p) =>
    $localize`:Error of the sign-in to a GitHub Enterprise Server; the host is a name like ghe.example.com@@error.clientIdMissing:The client ID for ${p["host"] ?? ""}:host: is missing. Add it in the settings under Sync, or use an access token instead.`,
  "sign-in-expired": () =>
    $localize`:@@error.signInExpired:The code has expired. Sign in again to get a new one.`,
  "sign-in-denied": () => $localize`:@@error.signInDenied:The sign-in was denied in the browser.`,
  "not-found": () => $localize`:@@error.notFound:The file or folder was not found`,
  "no-permission": () =>
    $localize`:@@error.noPermission:Nixe is not allowed to change this file or folder`,
  "outside-vault": () => $localize`:@@error.outsideVault:The path is outside the vault`,
  "invalid-name": () => $localize`:@@error.invalidName:The name is not valid`,
  "read-failed": () => $localize`:@@error.readFailed:The file could not be read`,
  "write-failed": () => $localize`:@@error.writeFailed:The file could not be written`,
  "vault-busy": () =>
    $localize`:Error of a Git action (save, sync, undo) that waited too long for another one of the same vault@@error.vaultBusy:Another Git action of the vault is still running. Try again in a moment.`,
  "repair-failed": (p) =>
    $localize`:Error of a sync that found the Git repository of the vault left broken (by an interrupted sync or by Git) and could not repair it without guessing; reason is the core's English text@@error.repairFailed:The sync could not repair the vault's Git repository: ${p["reason"] ?? ""}:reason:`,
  // A `.base` file names its own error (`docs/bases.md`, Errors); its text is no other code's.
  "not-openable": (p) =>
    $localize`:@@error.notOpenable:Nixe does not open programs and scripts: ${p["path"] ?? ""}:path:`,
  "not-chosen": (p) =>
    $localize`:@@error.notChosen:Nixe has no access to ${p["path"] ?? ""}:path:. Open its folder or add it to the workspace.`,
  base: (_, detail) => detail,
  "search-too-long": () =>
    $localize`:Shown in the place of the results of a search that was ended after 10 seconds@@error.searchTooLong:The search took too long. Add a word or a filter.`,
  "invalid-search": (p) =>
    $localize`:Shown in the place of the results of a search; reason is the English text of the regex library@@error.invalidSearch:The regular expression is not valid: ${p["reason"] ?? ""}:reason:`,
  unknown: (_, detail) => detail,
};

/** Whether a value is a command error with a known code. */
export function isCommandError(value: unknown): value is CommandError {
  if (value === null || typeof value !== "object") return false;
  const { code, params, detail } = value as Record<string, unknown>;
  return (
    typeof code === "string" &&
    (COMMAND_ERROR_CODES as readonly string[]).includes(code) &&
    typeof detail === "string" &&
    params !== null &&
    typeof params === "object"
  );
}

/** The command error in a rejection, or null for a plain string or an `Error`. */
export function commandErrorOf(error: unknown): CommandError | null {
  return isCommandError(error) ? error : null;
}

/** The raw text of a rejection: the `detail` of a command error, else the string or `Error` message. */
export function errorDetail(error: unknown): string {
  if (isCommandError(error)) return error.detail;
  if (error !== null && typeof error === "object" && !(error instanceof Error)) {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string") return detail;
  }
  return String(error instanceof Error ? error.message : error).replace(/^Error: /, "");
}

/**
 * The message of an error in the language of the app. A command error gets the message of its
 * code (`base` and `unknown` show their raw text); a command that still returns a plain string shows as before.
 */
export function commandErrorMessage(error: unknown): string {
  if (isCommandError(error)) return MESSAGES[error.code](error.params, error.detail);
  return errorDetail(error);
}
