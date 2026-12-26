import type { TemplateRef } from "@angular/core";
import {
  Component,
  ElementRef,
  afterEveryRender,
  afterNextRender,
  effect,
  inject,
  viewChild,
} from "@angular/core";
import { HxSettingsView } from "@gravionlabs/helix-app";

import { PluginTooltips } from "../../core/plugins/plugin-tooltips";
import type { CustomSettingRow } from "../../core/settings/builtin-sections";
import type {
  GitTokenSetting,
  LocationsSetting,
  ShortcutSetting,
  ToolbarSetting,
  UnmappedSetting,
} from "../../core/settings/setting-rows";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { MobileShellService } from "../../core/shell/mobile-shell.service";
import { GitTokenSettingComponent } from "./git-token-setting.component";
import { LocationsSettingComponent } from "./locations-setting.component";
import { ShortcutSettingComponent } from "./shortcut-setting.component";
import { ToolbarSettingComponent } from "./toolbar-setting.component";
import { UnmappedSettingComponent } from "./unmapped-setting.component";

/**
 * The host of the settings tab (#730): helix's `hx-settings-view` with the page and the collapsed groups of
 * `SettingsPageService`, and the templates of the rows that have a component of their own. On the phone the
 * view is narrow: the list of pages or one page (#1442).
 */
@Component({
  selector: "app-settings",
  templateUrl: "./settings.component.html",
  styleUrl: "./settings.component.css",
  host: { role: "region", "[attr.aria-label]": "label" },
  imports: [
    GitTokenSettingComponent,
    HxSettingsView,
    LocationsSettingComponent,
    ShortcutSettingComponent,
    ToolbarSettingComponent,
    UnmappedSettingComponent,
  ],
})
export class SettingsComponent {
  protected readonly label = $localize`:@@settings.region:Settings`;
  protected readonly page = inject(SettingsPageService);
  protected readonly mobileShell = inject(MobileShellService);
  private readonly shortcutRow = viewChild<TemplateRef<unknown>>("shortcutRow");
  private readonly tokenRow = viewChild<TemplateRef<unknown>>("tokenRow");
  private readonly locationsRow = viewChild<TemplateRef<unknown>>("locationsRow");
  private readonly toolbarRow = viewChild<TemplateRef<unknown>>("toolbarRow");
  private readonly unmappedRow = viewChild<TemplateRef<unknown>>("unmappedRow");

  constructor() {
    // A restored tab (or another vault) has no Obsidian settings loaded yet.
    void this.page.refreshObsidian();
    void this.page.loadLocations();
    effect((onCleanup) => {
      const shortcut = this.shortcutRow();
      const token = this.tokenRow();
      const locations = this.locationsRow();
      const toolbar = this.toolbarRow();
      const unmapped = this.unmappedRow();
      if (shortcut && token && locations && toolbar && unmapped)
        onCleanup(this.page.useRows({ shortcut, token, locations, toolbar, unmapped }));
    });
    // Opening the tab puts the cursor into the search field, as before (#544).
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => host.querySelector<HTMLInputElement>('input[type="search"]')?.focus());
    // Helix has no tooltip for the name of a setting: it is put on the labels of a plugin's page.
    const tooltips = inject(PluginTooltips);
    afterEveryRender(() => tooltips.apply(this.page.page(), host));
  }

  /** The data of a custom row: the template only gets the helix item. */
  protected shortcut(item: unknown): ShortcutSetting {
    return (item as CustomSettingRow<ShortcutSetting>).row;
  }

  protected token(item: unknown): GitTokenSetting {
    return (item as CustomSettingRow<GitTokenSetting>).row;
  }

  protected locations(item: unknown): LocationsSetting {
    return (item as CustomSettingRow<LocationsSetting>).row;
  }

  protected toolbar(item: unknown): ToolbarSetting {
    return (item as CustomSettingRow<ToolbarSetting>).row;
  }

  protected unmapped(item: unknown): UnmappedSetting {
    return (item as CustomSettingRow<UnmappedSetting>).row;
  }
}
