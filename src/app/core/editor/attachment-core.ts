import type { Attached } from "../file/backend";
import { basename } from "../markdown/paths";

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
};

const pad = (n: number): string => String(n).padStart(2, "0");

/** The local time of `date` as `YYYYMMDDHHmmss`. */
const stamp = (date: Date): string =>
  `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
  `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

/** `Pasted image 20260316142530.png`; the number is the local time `YYYYMMDDHHmmss`. */
export function pastedImageName(date: Date, mime = "image/png"): string {
  return `Pasted image ${stamp(date)}.${IMAGE_EXTENSIONS[mime] ?? "png"}`;
}

/** `Photo 20260316142530.jpg`, the name of a picked photo in the inbox (#1396). */
export function photoName(date: Date): string {
  return `Photo ${stamp(date)}.jpg`;
}

/**
 * `![[name]]` for a vault-relative path; the full path when another file of the vault has the same
 * name, so the link stays unambiguous.
 */
export function embedFor(relativePath: string, vaultFiles: readonly string[]): string {
  const name = basename(relativePath);
  const clash = vaultFiles.some((f) => f !== relativePath && basename(f) === name);
  return `![[${clash ? relativePath : name}]]`;
}

/**
 * The paths the pastes or drops wrote, in order (a scan gives one per page), and a message for each
 * file whose conversion failed in the inbox (#949): its original was written instead.
 */
export function collectAttached(results: readonly Attached[]): {
  paths: string[];
  warnings: string[];
} {
  return {
    paths: results.flatMap((r) => r.paths),
    warnings: results
      .filter((r) => r.warning !== null)
      .map(
        (r) =>
          $localize`:@@editor.attach.notConverted:${basename(r.paths[0] ?? "")}:name: was not shrunk and is kept as it is: ${r.warning}:reason:`,
      ),
  };
}
