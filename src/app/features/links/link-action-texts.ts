// The texts of the actions on a link (`LinkActionsService`). Functions, not constants: `$localize`
// needs the translation, which is loaded after the modules are evaluated.
import { pluralForm } from "../../core/i18n/ui-locale";
import type { LinkStatus } from "./link-list";

/** "1 link" or "3 links". */
export const count = (n: number): string =>
  pluralForm(n) === "one"
    ? $localize`:@@links.count.one:${n}:count: link`
    : $localize`:@@links.count.other:${n}:count: links`;

export const noAddress = (title: string): string =>
  $localize`:@@links.action.noAddress:${title}:title: has no web address.`;
export const notLinkNote = (path: string): string =>
  $localize`:@@links.action.notLinkNote:${path}:path: is not a link note.`;
export const noVault = (): string => $localize`:@@links.action.noVault:No vault is open.`;

export const exportFailed = (): string =>
  $localize`:@@links.action.exportFailed:The links were not exported`;
export const exportTitle = (): string =>
  $localize`:@@links.action.exportTitle:Export links as bookmarks`;
export const exportFilter = (): string => $localize`:@@links.action.exportFilter:Bookmarks`;
export const exported = (links: number, skipped: number): string =>
  skipped
    ? $localize`:@@links.action.exportedSkipped:Exported ${count(links)}:count:, ${skipped}:skipped: without a web address left out.`
    : $localize`:@@links.action.exported:Exported ${count(links)}:count:.`;

export const markFailed = (title: string, status: LinkStatus): string =>
  status === "read"
    ? $localize`:@@links.action.markReadFailed:${title}:title: was not marked read`
    : $localize`:@@links.action.markUnreadFailed:${title}:title: was not marked unread`;
export const pinFailed = (title: string, pinned: boolean): string =>
  pinned
    ? $localize`:@@links.action.pinFailed:${title}:title: was not pinned`
    : $localize`:@@links.action.unpinFailed:${title}:title: was not unpinned`;
export const notMarked = (status: LinkStatus): string =>
  status === "read"
    ? $localize`:@@links.action.notMarkedRead:Not marked read`
    : $localize`:@@links.action.notMarkedUnread:Not marked unread`;
export const notPinned = (pinned: boolean): string =>
  pinned
    ? $localize`:@@links.action.notPinned:Not pinned`
    : $localize`:@@links.action.notUnpinned:Not unpinned`;
export const notTagged = (): string => $localize`:@@links.action.notTagged:Not tagged`;
export const failedList = (failure: string, list: string): string =>
  $localize`:@@links.action.failedList:${failure}:failure:: ${list}:list:`;

export const openFailed = (url: string): string =>
  $localize`:@@links.action.openFailed:${url}:url: was not opened`;
export const copyFailed = (): string =>
  $localize`:@@links.action.copyFailed:The URL was not copied`;
export const archiveFailed = (title: string): string =>
  $localize`:@@links.action.archiveFailed:${title}:title: was not archived again`;
export const archiving = (title: string, queued: boolean): string =>
  queued
    ? $localize`:@@links.action.archiving:Archiving “${title}:title:” again…`
    : $localize`:@@links.action.nothingToArchive:Nothing to archive: “${title}:title:” has its reader text, and links.archive asks for no copies.`;

export const deleteFailed = (title: string): string =>
  $localize`:@@links.action.deleteFailed:${title}:title: was not deleted`;
export const archiveStayed = (title: string, files: string): string =>
  $localize`:@@links.action.archiveStayed:Archive files of ${title}:title: stayed: ${files}:files:`;
export const deleted = (title: string): string =>
  $localize`:@@links.action.deleted:Deleted “${title}:title:”`;
export const restoreFailed = (title: string): string =>
  $localize`:@@links.action.restoreFailed:${title}:title: was not restored`;
export const restored = (title: string): string =>
  $localize`:@@links.action.restored:Restored “${title}:title:”`;

export const notMoved = (): string => $localize`:@@links.action.notMoved:Not moved`;
export const moved = (n: number, folder: string): string =>
  $localize`:@@links.action.moved:Moved ${count(n)}:count: to “${folder}:folder:”`;
export const moveBackFailed = (): string =>
  $localize`:@@links.action.moveBackFailed:The links were not moved back`;
export const notMovedBack = (): string => $localize`:@@links.action.notMovedBack:Not moved back`;
export const movedBack = (n: number): string =>
  $localize`:@@links.action.movedBack:Moved back ${count(n)}:count:`;

export const deleteAllConfirm = (n: number): string =>
  $localize`:@@links.action.deleteAllConfirm:Delete ${count(n)}:count:? They go to the trash of the vault.`;
export const deleteAllTitle = (): string => $localize`:@@links.action.deleteAllTitle:Delete links`;
export const deleteAllOk = (n: number): string =>
  $localize`:@@links.action.deleteAllOk:Delete ${count(n)}:count:`;
export const notDeleted = (): string => $localize`:@@links.action.notDeleted:Not deleted`;
export const deletedMany = (n: number): string =>
  $localize`:@@links.action.deletedMany:Deleted ${count(n)}:count:`;
export const restoreAllFailed = (): string =>
  $localize`:@@links.action.restoreAllFailed:The links were not restored`;
export const notRestored = (): string => $localize`:@@links.action.notRestored:Not restored`;
export const restoredMany = (n: number): string =>
  $localize`:@@links.action.restoredMany:Restored ${count(n)}:count:`;

export const reportFailed = (verb: string, list: string): string =>
  $localize`:@@links.action.reportFailed:${verb}:verb:: ${list}:list:.`;
export const reportStayed = (warnings: string): string =>
  $localize`:@@links.action.reportStayed:Archive files or links stayed: ${warnings}:warnings:.`;

export const moveFailed = (title: string): string =>
  $localize`:@@links.action.moveFailed:${title}:title: was not moved`;
export const archiveFollowFailed = (title: string): string =>
  $localize`:@@links.action.archiveFollowFailed:The archive of ${title}:title: did not follow the note`;
export const renameFailed = (title: string): string =>
  $localize`:@@links.action.renameFailed:${title}:title: was not renamed`;
