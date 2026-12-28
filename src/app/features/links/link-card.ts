// What a card of the Links view shows of its link: cover, favicon, badges, host and date.
import { displayDate } from "../../core/date";
import type { NoteFormats } from "../../core/file/backend-vault";
import type { LinkItem } from "../../core/links/link-list";

export type ArchiveFormat = "reader" | "html" | "screenshot" | "pdf" | "image";

/** An archive format a link note has, as a badge on the cover of its card. */
export interface ArchiveBadge {
  format: ArchiveFormat;
  label: string;
  /** The file next to the note; null for the reader text, which is in the note and for a copy not made. */
  file: string | null;
  /** `queued` and `unavailable` have no file yet: the badge is muted. */
  state: "done" | "queued" | "unavailable";
  /** Why the copy is unavailable; empty otherwise. */
  reason: string;
}

const FILES = [
  { format: "html", extension: "html" },
  { format: "screenshot", extension: "png" },
  { format: "pdf", extension: "pdf" },
] as const;

/** The text of the badge of a format in the UI language. */
const badgeLabel = (format: ArchiveFormat): string => {
  switch (format) {
    case "reader":
      return $localize`:@@links.badge.reader:Reader`;
    case "html":
      return $localize`:@@links.badge.html:HTML`;
    case "screenshot":
      return $localize`:@@links.badge.screenshot:Screenshot`;
    case "pdf":
      return $localize`:@@links.badge.pdf:PDF`;
    case "image":
      return $localize`:@@links.badge.image:Image`;
  }
};

/** An image that is the page itself (`.archive/<stem>.file.<ext>`). */
const IMAGE_FILE = /^\.archive\/[^/\\]+\.file\.(png|jpe?g|gif|webp|svg)$/;

/** The archive file with this extension; a name that leaves `.archive/` is not one. */
function archiveFile(names: readonly string[], extension: string): string | null {
  const pattern = new RegExp(`^\\.archive/[^/\\\\]+\\.${extension}$`);
  // `<stem>.file.png` is an image that was the page, not a screenshot.
  return names.find((name) => pattern.test(name) && !IMAGE_FILE.test(name)) ?? null;
}

/** The badges in their fixed order: reader text, HTML, screenshot, PDF, image. */
export function archiveBadges(
  link: LinkItem,
  hasReaderText: boolean,
  states: NoteFormats = {},
): ArchiveBadge[] {
  const files = FILES.flatMap(({ format, extension }): ArchiveBadge[] => {
    const label = badgeLabel(format);
    const file = archiveFile(link.archive, extension);
    // A file that exists is the copy, whatever the state file says.
    if (file !== null) return [{ format, label, file, state: "done", reason: "" }];
    const pending = states[format];
    if (pending === undefined) return [];
    // Done, but the list does not know the file yet: the badge stays muted until it does.
    if (pending.state === "done")
      return [{ format, label, file: null, state: "queued", reason: "" }];
    const reason = pending.state === "unavailable" ? pending.reason : "";
    return [{ format, label, file: null, state: pending.state, reason }];
  });
  const image = imageFile(link);
  if (image !== null)
    files.push({
      format: "image",
      label: badgeLabel("image"),
      file: image,
      state: "done",
      reason: "",
    });
  return hasReaderText
    ? [
        { format: "reader", label: badgeLabel("reader"), file: null, state: "done", reason: "" },
        ...files,
      ]
    : files;
}

/**
 * The stored states without the `done` ones that `keep` does not name. The queue keeps `done`
 * for good, so one without a file in the list is only news while an event of this session says it.
 */
export function withoutStoredDone(
  all: ReadonlyMap<string, NoteFormats>,
  keep: (note: string, format: string) => boolean,
): ReadonlyMap<string, NoteFormats> {
  const result = new Map<string, NoteFormats>();
  for (const [note, formats] of all) {
    const kept = Object.fromEntries(
      Object.entries(formats).filter(([format, f]) => f.state !== "done" || keep(note, format)),
    ) as NoteFormats;
    if (Object.keys(kept).length > 0) result.set(note, kept);
  }
  return result;
}

/** The note with the formats of a `link-archive-changed` event; the others stay as they were. */
export function withStates(
  all: ReadonlyMap<string, NoteFormats>,
  note: string,
  formats: NoteFormats,
): ReadonlyMap<string, NoteFormats> {
  return new Map(all).set(note, formats);
}

/** The image of a link to an image (`.archive/<stem>.file.<ext>`); null without one. */
function imageFile(link: LinkItem): string | null {
  return link.archive.find((name) => IMAGE_FILE.test(name)) ?? null;
}

/** The image file of a link to an image, relative to the vault; null without one. */
export function imageFilePath(link: LinkItem): string | null {
  const file = imageFile(link);
  return file === null ? null : link.path.slice(0, link.path.lastIndexOf("/") + 1) + file;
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
