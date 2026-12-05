import type { GitStatus } from "../file/backend";
import { pluralForm } from "../i18n/ui-locale";

const MINUTE = 60_000;

/** "just now", "5 minutes ago", "2 hours ago", "3 days ago". */
export function timeAgo(then: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - then) / MINUTE);
  if (minutes < 1) return $localize`:@@time.justNow:just now`;
  if (minutes < 60) {
    return pluralForm(minutes) === "one"
      ? $localize`:@@time.minutes.one:${minutes}:count: minute ago`
      : $localize`:@@time.minutes.other:${minutes}:count: minutes ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return pluralForm(hours) === "one"
      ? $localize`:@@time.hours.one:${hours}:count: hour ago`
      : $localize`:@@time.hours.other:${hours}:count: hours ago`;
  }
  const days = Math.floor(hours / 24);
  return pluralForm(days) === "one"
    ? $localize`:@@time.days.one:${days}:count: day ago`
    : $localize`:@@time.days.other:${days}:count: days ago`;
}

/** The state of the vault in one sentence, without Git terms. */
export function syncSummary(status: GitStatus, lastSynced: number | null, now: number): string {
  const unsaved = status.changes.length;
  if (unsaved > 0) {
    return pluralForm(unsaved) === "one"
      ? $localize`:@@sync.summary.unsaved.one:${unsaved}:count: change not saved yet`
      : $localize`:@@sync.summary.unsaved.other:${unsaved}:count: changes not saved yet`;
  }
  if (!status.hasRemote) return $localize`:@@sync.summary.saved:Everything is saved`;
  const parts = [
    status.ahead > 0
      ? pluralForm(status.ahead) === "one"
        ? $localize`:@@sync.summary.toSend.one:${status.ahead}:count: version to send`
        : $localize`:@@sync.summary.toSend.other:${status.ahead}:count: versions to send`
      : "",
    status.behind > 0
      ? $localize`:Part of the sync summary - number of versions of others waiting on the server@@sync.summary.toReceive:${status.behind}:count: to receive`
      : "",
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  return lastSynced === null
    ? $localize`:@@sync.summary.synced:Everything is synced`
    : $localize`:@@sync.summary.syncedAgo:Everything is synced · ${timeAgo(lastSynced, now)}:ago:`;
}
