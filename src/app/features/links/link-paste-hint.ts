import { modKey } from "../palette/key-hints.component";

/** The muted line below **New Link**; the key is ⌘ on macOS. */
export const pasteHint = (): string =>
  $localize`:@@links.paste.hint:or paste a URL with ${modKey()}:key:+V`;

/** The sentence of the empty states that names the paste. */
export const pasteEmpty = (): string =>
  $localize`:@@links.paste.empty:Or paste a URL with ${modKey()}:key:+V.`;
