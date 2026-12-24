import type { HxSettingItem, HxSettingsGroup, HxSettingsPage } from "@gravionlabs/helix-app";
import { HX_SETTINGS_GROUP_APPEARANCE, HX_SETTINGS_GROUP_GENERAL } from "@gravionlabs/helix-app";

/**
 * helix's own groups of the settings tree with translated titles; registered under helix's ids, so they
 * replace its English ones.
 */
export const helixGroups = (): readonly HxSettingsGroup[] => [
  {
    id: HX_SETTINGS_GROUP_APPEARANCE,
    title: $localize`:@@settings.groups.appearance:Appearance & Behavior`,
    order: 0,
  },
  {
    id: HX_SETTINGS_GROUP_GENERAL,
    title: $localize`:@@settings.groups.general:General`,
    order: 1000,
  },
];

/**
 * helix's Appearance page with translated texts; helix takes no labels for it (`docs/frontend/i18n.md`). The
 * texts are picked by the ids of helix's sections, items and options; nixe's sections pass unchanged. Register
 * the result once, in place of helix's page.
 */
export function localizedAppearancePage(page: HxSettingsPage): HxSettingsPage {
  const titles: Record<string, string> = {
    theme: $localize`:Section of the color mode and density@@settings.appearance.colorMode.title:Theme`,
    fonts: $localize`:@@settings.appearance.fonts.title:Fonts`,
  };
  const labels: Record<string, string> = {
    theme: $localize`:Color mode, light or dark@@settings.appearance.colorMode.label:Theme`,
    density: $localize`:@@settings.appearance.density.label:Density`,
    "ui-font-family": $localize`:@@settings.appearance.uiFontFamily.label:UI font family`,
    "ui-font-size": $localize`:@@settings.appearance.uiFontSize.label:UI font size`,
  };
  const options: Record<string, string> = {
    light: $localize`:@@settings.appearance.colorMode.light:Light`,
    dark: $localize`:@@settings.appearance.colorMode.dark:Dark`,
    system: $localize`:@@settings.appearance.colorMode.system:System`,
    comfortable: $localize`:@@settings.appearance.density.comfortable:Comfortable`,
    compact: $localize`:@@settings.appearance.density.compact:Compact`,
  };
  const placeholder = $localize`:@@settings.appearance.uiFontFamily.placeholder:Default`;
  const item = (i: HxSettingItem): HxSettingItem => {
    const label = labels[i.id] ?? i.label;
    if (i.kind === "segmented") {
      const translated = i.options.map((o) => ({ ...o, label: options[o.value] ?? o.label }));
      return { ...i, label, options: translated };
    }
    if (i.kind === "text" && i.id === "ui-font-family") return { ...i, label, placeholder };
    return { ...i, label };
  };
  return {
    ...page,
    title: $localize`:@@settings.appearance.page:Appearance`,
    sections: () =>
      page.sections().map((section) => {
        const title = titles[section.id];
        return title ? { ...section, title, items: section.items.map(item) } : section;
      }),
  };
}
