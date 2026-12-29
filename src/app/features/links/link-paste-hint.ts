/** The keys of the paste, for `hx-kbd`; the modifier is ⌘ on macOS. */
export const pasteKeys = (): string[] => [navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl", "V"];
