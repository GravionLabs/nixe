/** The messages of the highlight commands when they write nothing (#823). */
export const HIGHLIGHT_MESSAGES = {
  // Getters: the text is looked up when it is shown, after the translation is loaded.
  get noSelection(): string {
    return $localize`:@@epub.highlight.noSelection:Select a passage of the book first`;
  },
  get fixedLayout(): string {
    return $localize`:@@epub.highlight.fixedLayout:A book with a fixed layout cannot be highlighted`;
  },
  get outsideRoots(): string {
    return $localize`:@@epub.highlight.outsideRoots:Only a book in the vault or a folder of the workspace can be highlighted`;
  },
  get noHighlight(): string {
    return $localize`:@@viewer.highlight.noHighlight:The selection is in no highlight`;
  },
  get notInBook(): string {
    return $localize`:@@epub.highlight.notInBook:The passage of the highlight is not in the book`;
  },
};
