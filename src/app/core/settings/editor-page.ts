import type { HxSettingItem, HxSettingsPage } from "@gravionlabs/helix-app";

import { sanitizeMode } from "../preview/preview-core";
import { sanitizePropertiesDisplay, sanitizeViewMode } from "./settings-core";
import type { SettingsService } from "./settings.service";

/** The Editor page. */
export function editorPage(s: SettingsService): HxSettingsPage {
  const toggle = (
    id: string,
    label: string,
    signal: { (): boolean; set(v: boolean): void },
    description: string,
    keywords: string[],
  ): HxSettingItem => ({
    kind: "toggle",
    id,
    label,
    description,
    keywords,
    get: () => signal(),
    set: (v) => signal.set(v),
  });
  const items = (): HxSettingItem[] => [
    toggle(
      "math",
      $localize`:@@settings.editor.math.label:LaTeX math`,
      s.math,
      $localize`:@@settings.editor.math.description:Render $…$ and $$…$$ with KaTeX.`,
      ["formula", "katex"],
    ),
    toggle(
      "wrap-code",
      $localize`:@@settings.editor.wrapCode.label:Wrap lines in code blocks`,
      s.wrapCode,
      $localize`:@@settings.editor.wrapCode.description:Wrap long lines instead of scrolling sideways.`,
      ["code", "scroll", "horizontal"],
    ),
    toggle(
      "auto-pair",
      $localize`:@@settings.editor.autoPair.label:Pair brackets and quotes`,
      s.autoPair,
      $localize`:@@settings.editor.autoPair.description:Typing a bracket or quote adds the closing one. With text selected, the bracket, quote or Markdown mark goes around it.`,
      ["bracket", "quote", "wrap", "selection", "autopair"],
    ),
    toggle(
      "line-numbers",
      $localize`:@@settings.editor.lineNumbers.label:Show line numbers`,
      s.lineNumbers,
      $localize`:@@settings.editor.lineNumbers.description:Number every line of the file in the editor, in source mode and live preview.`,
      ["gutter", "line number", "source"],
    ),
    toggle(
      "preview-tabs",
      $localize`:@@settings.editor.previewTabs.label:Open notes in a preview tab`,
      s.previewTabs,
      $localize`:@@settings.editor.previewTabs.description:A click opens a note in the italic preview tab, the next click replaces it; a double click, an edit or a save keeps the tab. Off: every click opens a note in a tab that stays.`,
      ["tab", "single click", "double click", "pin", "italic"],
    ),
    {
      kind: "select",
      id: "link-preview",
      label: $localize`:@@settings.editor.linkPreview.label:Link preview`,
      description: $localize`:@@settings.editor.linkPreview.description:Preview a note when hovering a link to it.`,
      keywords: ["hover", "popover"],
      options: [
        {
          value: "modifier",
          label: $localize`:@@settings.editor.linkPreview.modifier:Only with ⌘/Ctrl held`,
        },
        { value: "always", label: $localize`:@@settings.editor.linkPreview.always:Always` },
      ],
      get: () => s.linkPreview(),
      set: (v) => s.linkPreview.set(sanitizeMode(v)),
    },
    {
      kind: "select",
      id: "default-view",
      label: $localize`:@@settings.editor.defaultView.label:Default view for notes`,
      description: $localize`:@@settings.editor.defaultView.description:The mode a new tab opens its note in. Each tab keeps its own mode.`,
      keywords: ["reading", "source", "live preview", "read only", "mode"],
      options: [
        { value: "live", label: $localize`:@@settings.editor.defaultView.live:Live preview` },
        { value: "source", label: $localize`:@@settings.editor.defaultView.source:Source` },
        { value: "reading", label: $localize`:@@settings.editor.defaultView.reading:Reading` },
      ],
      get: () => s.defaultView(),
      set: (v) => s.defaultView.set(sanitizeViewMode(v)),
    },
    {
      kind: "select",
      id: "properties-display",
      label: $localize`:@@settings.editor.properties.label:Properties in document`,
      description: $localize`:@@settings.editor.properties.description:How the properties of a note show above its text.`,
      keywords: ["frontmatter", "fold", "hide", "yaml"],
      options: [
        { value: "visible", label: $localize`:@@settings.editor.properties.visible:Visible` },
        { value: "folded", label: $localize`:@@settings.editor.properties.folded:Folded` },
        { value: "hidden", label: $localize`:@@settings.editor.properties.hidden:Hidden` },
      ],
      get: () => s.propertiesDisplay(),
      set: (v) => s.propertiesDisplay.set(sanitizePropertiesDisplay(v)),
    },
  ];
  return {
    id: "editor",
    group: "editor",
    title: $localize`:@@settings.groups.editor:Editor`,
    order: 10,
    sections: () => [{ id: "editor", items: items() }],
  };
}
