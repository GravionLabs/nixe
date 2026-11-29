import { NgTemplateOutlet } from "@angular/common";
import type { ElementRef } from "@angular/core";
import { Component, effect, inject, viewChild } from "@angular/core";
import { HxButton, HxField, HxFieldset, HxInput, HxSelect, HxSwitch } from "@gravionlabs/helix-ui";

import type { SettingItem } from "../../core/settings/settings-registry";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { GitTokenSettingComponent } from "./git-token-setting.component";
import { LocationsSettingComponent } from "./locations-setting.component";
import { ShortcutSettingComponent } from "./shortcut-setting.component";

/** The settings page: sections on the left, the settings of the section (or the search matches) on the right. */
@Component({
  selector: "app-settings",
  templateUrl: "./settings.component.html",
  styleUrl: "./settings.component.css",
  imports: [
    GitTokenSettingComponent,
    HxButton,
    HxField,
    HxFieldset,
    HxInput,
    HxSelect,
    HxSwitch,
    LocationsSettingComponent,
    NgTemplateOutlet,
    ShortcutSettingComponent,
  ],
})
export class SettingsComponent {
  protected readonly page = inject(SettingsPageService);
  private readonly input = viewChild<ElementRef<HTMLInputElement>>("search");

  constructor() {
    // A restored tab (or another vault) has no Obsidian settings loaded yet.
    void this.page.refreshObsidian();
    void this.page.loadLocations();
    effect(() => this.input()?.nativeElement.focus());
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected setSelect(item: Extract<SettingItem, { kind: "select" }>, value: unknown): void {
    if (typeof value === "string") item.set(value);
  }

  protected setNumber(item: Extract<SettingItem, { kind: "number" }>, event: Event): void {
    const value = Number(this.value(event));
    if (Number.isFinite(value)) item.set(value);
  }
}
