// What a card of the Links view shows of its link: cover, favicon, badges, host and date.
import { displayDate } from "../../core/date";
import type { LinkItem } from "./link-list";

export type ArchiveFormat = "reader" | "html" | "screenshot" | "pdf";

/** An archive format a link note has, as a badge on the cover of its card. */
export interface ArchiveBadge {
  format: ArchiveFormat;
  label: string;
  /** The file next to the note; null for the reader text, which is in the note. */
  file: string | null;
}

const FILES = [
  { format: "html", label: "HTML", extension: "html" },
  { format: "screenshot", label: "Screenshot", extension: "png" },
  { format: "pdf", label: "PDF", extension: "pdf" },
] as const;

/** The archive file with this extension; a name that leaves `.archive/` is not one. */
function archiveFile(names: readonly string[], extension: string): string | null {
  const pattern = new RegExp(`^\\.archive/[^/\\\\]+\\.${extension}$`);
  return names.find((name) => pattern.test(name)) ?? null;
}

/** The badges in their fixed order: reader text, HTML, screenshot, PDF. */
export function archiveBadges(link: LinkItem, hasReaderText: boolean): ArchiveBadge[] {
  const files = FILES.flatMap(({ format, label, extension }): ArchiveBadge[] => {
    const file = archiveFile(link.archive, extension);
    return file === null ? [] : [{ format, label, file }];
  });
  return hasReaderText ? [{ format: "reader", label: "Reader", file: null }, ...files] : files;
}

/** The screenshot of the archive, relative to the vault; null without one. */
export function screenshotPath(link: LinkItem): string | null {
  const file = archiveFile(link.archive, "png");
  if (file === null) return null;
  return link.path.slice(0, link.path.lastIndexOf("/") + 1) + file;
}

/** The first image that can be shown: the `image`, then the screenshot; null for neither. */
export function coverSource(
  image: string | null,
  screenshot: string | null,
  failed: ReadonlySet<string>,
): string | null {
  return [image, screenshot].find((source) => source !== null && !failed.has(source)) ?? null;
}

function parsed(address: string | null): URL | null {
  try {
    return address === null ? null : new URL(address);
  } catch {
    return null;
  }
}

/** The host of the page without a leading `www.`; empty without an address. */
export function linkHost(link: LinkItem): string {
  return parsed(link.url)?.host.replace(/^www\./, "") ?? "";
}

/** The `favicon` of the note, else `/favicon.ico` of the host of its page. */
export function faviconAddress(link: LinkItem): string | null {
  if (link.favicon !== null) return link.favicon;
  const host = parsed(link.url)?.host;
  return host ? `https://${host}/favicon.ico` : null;
}

/** The `saved` value as a day; one that is no date stays as written. */
export function savedDate(saved: string): string {
  // A day without a time is a local day, not midnight in UTC.
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(saved) ? `${saved}T00:00` : saved);
  return Number.isNaN(time) ? saved : displayDate(new Date(time));
}
