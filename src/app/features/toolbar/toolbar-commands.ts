/** The commands of the "…" menu at the end of the toolbar: a separator stands between two groups. */
export const TOOLBAR_MENU: readonly (readonly string[])[] = [
  ["new-link", "new-base", "new-folder"],
  ["export-html", "export-pdf", "print"],
  ["note-history"],
  ["split-right"],
  ["extract-selection", "extract-heading", "merge-into"],
  ["reveal-active-note"],
  ["undo-vault-operation"],
];
