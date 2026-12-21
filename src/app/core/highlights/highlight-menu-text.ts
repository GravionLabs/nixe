/**
 * The texts of the highlight menu and of its comment dialogs, shared by the PDF and the EPUB tab.
 * Getters: the text is looked up when it is shown, after the translation is loaded.
 */
export const menuText = {
  get highlight(): string {
    return $localize`:@@viewer.highlight.menu.highlight:Highlight`;
  },
  get withComment(): string {
    return $localize`:@@viewer.highlight.menu.withComment:Highlight with comment`;
  },
  get noComment(): string {
    return $localize`:@@viewer.highlight.menu.noComment:No comment`;
  },
  get editComment(): string {
    return $localize`:@@viewer.highlight.menu.editComment:Edit comment`;
  },
  get remove(): string {
    return $localize`:@@viewer.highlight.menu.remove:Remove highlight`;
  },
  get createNote(): string {
    return $localize`:@@highlights.menu.createNote:Create note from highlights`;
  },
  get withCommentTitle(): string {
    return $localize`:@@viewer.highlight.withComment.title:Highlight with comment`;
  },
  get editCommentTitle(): string {
    return $localize`:@@viewer.highlight.editComment.title:Edit highlight comment`;
  },
};
