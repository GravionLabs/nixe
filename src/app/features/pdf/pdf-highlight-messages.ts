/** The messages of the highlight commands in a PDF tab when they write nothing (#829). */
export const PDF_HIGHLIGHT_MESSAGES = {
  // Getters: the text is looked up when it is shown, after the translation is loaded.
  get noSelection(): string {
    return $localize`:@@pdf.highlight.noSelection:Select a passage of the PDF first`;
  },
  get noText(): string {
    return $localize`:@@pdf.highlight.noText:This page has no text layer (a scan): it cannot be highlighted`;
  },
  get acrossPages(): string {
    return $localize`:@@pdf.highlight.acrossPages:A selection across pages cannot be highlighted: select a passage of one page`;
  },
  get outsideRoots(): string {
    return $localize`:@@pdf.highlight.outsideRoots:Only a PDF in the vault or a folder of the workspace can be highlighted`;
  },
  get noHighlight(): string {
    return $localize`:@@viewer.highlight.noHighlight:The selection is in no highlight`;
  },
};
