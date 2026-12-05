import { modKey } from "../palette/key-hints.component";

/** The keys of the paste, for `hx-kbd`; the modifier is ⌘ on macOS. */
export const pasteKeys = (): string[] => [modKey(), "V"];
