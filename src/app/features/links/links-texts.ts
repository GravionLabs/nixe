// The texts of the Links page that are built from state. Functions, not constants: `$localize`
// needs the translation, which is loaded after the modules are evaluated.
import { pluralForm } from "../../core/i18n/ui-locale";
import type { ArchiveBadge } from "./link-card";
import type { LinkItem, LinkStatus } from "../../core/links/link-list";

export const linksTexts = {
  /** The label of an archive badge: what it opens or why it does not. */
  badge(badge: ArchiveBadge, link: LinkItem): string {
    if (badge.state === "queued") {
      return $localize`:@@links.badge.queued:${badge.label}:format: of ${link.title}:title: is being made`;
    }
    if (badge.state === "unavailable") {
      return $localize`:@@links.badge.unavailable:${badge.label}:format: of ${link.title}:title: is unavailable: ${badge.reason}:reason:`;
    }
    return $localize`:@@links.badge.open:Open ${badge.label}:format: of ${link.title}:title:`;
  },

  badgeOpenFailed(badge: ArchiveBadge, link: LinkItem, reason: string): string {
    return $localize`:@@links.badge.openFailed:The ${badge.label}:format: archive of ${link.title}:title: was not opened: ${reason}:reason:`;
  },

  markFailed(title: string, status: LinkStatus, reason: string): string {
    return status === "read"
      ? $localize`:@@links.mark.readFailed:${title}:title: was not marked read: ${reason}:reason:`
      : $localize`:@@links.mark.unreadFailed:${title}:title: was not marked unread: ${reason}:reason:`;
  },

  indexUnavailable(): string {
    return $localize`:@@links.error.indexUnavailable:The vault index is not available.`;
  },

  actionsFor(link: LinkItem): string {
    return $localize`:@@links.card.actionsFor:Actions for ${link.title}:title:`;
  },

  titleTip(link: LinkItem): string {
    return link.url
      ? $localize`:@@links.card.titleTip:${link.path}:path: (Ctrl/Cmd+click opens ${link.url}:url:)`
      : link.path;
  },

  markLabel(link: LinkItem): string {
    return link.status === "read"
      ? $localize`:@@links.card.markUnreadOf:Mark ${link.title}:title: unread`
      : $localize`:@@links.card.markReadOf:Mark ${link.title}:title: read`;
  },

  markText(link: LinkItem): string {
    return link.status === "read"
      ? $localize`:@@links.menu.markUnread:Mark unread`
      : $localize`:@@links.menu.markRead:Mark read`;
  },

  status(status: string): string {
    return status === "read"
      ? $localize`:@@links.status.read:Read`
      : status === "unread"
        ? $localize`:@@links.status.unread:Unread`
        : status;
  },

  direction(ascending: boolean): string {
    return ascending
      ? $localize`:@@links.sort.ascending:Ascending`
      : $localize`:@@links.sort.descending:Descending`;
  },

  /** "3 read links hidden" for the status filter; `hidden` is the status of the hidden links. */
  hidden(n: number, hidden: "read" | "unread"): string {
    const one = pluralForm(n) === "one";
    if (hidden === "read") {
      return one
        ? $localize`:@@links.hidden.read.one:${n}:count: read link hidden`
        : $localize`:@@links.hidden.read.other:${n}:count: read links hidden`;
    }
    return one
      ? $localize`:@@links.hidden.unread.one:${n}:count: unread link hidden`
      : $localize`:@@links.hidden.unread.other:${n}:count: unread links hidden`;
  },

  noUnread(hidden: number): string {
    return hidden > 0
      ? $localize`:@@links.noUnreadHidden:No unread links. ${hidden}:count: read hidden.`
      : $localize`:@@links.noUnread:No unread links.`;
  },
};
