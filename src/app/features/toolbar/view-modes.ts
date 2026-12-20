import type { DocumentService } from "../../core/file/document.service";
import type { EditorService } from "../../core/editor/editor.service";
import type { ViewMode } from "../../core/settings/settings-core";

/** The view modes of a note as the controls show them (the toolbar, the note bar of the phone). */
export function viewModes(): readonly {
  id: ViewMode;
  label: string;
  shortcut: string;
  icon: string;
}[] {
  return [
    {
      id: "live",
      label: $localize`:@@toolbar.mode.live:Live preview`,
      shortcut: "toggle-editor",
      icon: "M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1zM14 7l3 3",
    },
    {
      id: "reading",
      label: $localize`:@@toolbar.mode.reading:Reading`,
      shortcut: "toggle-reading",
      icon: "M12 6.5C10 5 7 4.5 3 5v13c4-.5 7 0 9 1.5 2-1.5 5-2 9-1.5V5c-4-.5-7 0-9 1.5zM12 6.5v13",
    },
    {
      id: "source",
      label: $localize`:@@toolbar.mode.source:Source`,
      shortcut: "toggle-editor",
      icon: "M8 7l-5 5 5 5M16 7l5 5-5 5",
    },
  ];
}

/** No note, or an external change that holds the editor open, leaves the mode as it is. */
export function viewModeDisabled(doc: DocumentService, editor: EditorService): boolean {
  return doc.path() === null || (editor.editing() && editor.blocked());
}
