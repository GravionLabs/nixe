import { Component, input, signal } from "@angular/core";
import { HxButton, HxInput } from "@gravionlabs/helix-ui";

import type { LocationsSetting } from "../../core/settings/setting-rows";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** The location variables in their settings row: list, add, edit and remove. */
@Component({
  selector: "app-locations-setting",
  templateUrl: "./locations-setting.component.html",
  styleUrl: "./locations-setting.component.css",
  imports: [HxButton, HxInput],
})
export class LocationsSettingComponent {
  readonly item = input.required<LocationsSetting>();

  protected readonly locName = signal("");
  protected readonly locPath = signal("");
  /** The name of the row being edited; null while a new variable is typed. */
  protected readonly locPrevious = signal<string | null>(null);
  protected readonly locError = signal("");

  protected editLocation(v: { name: string; path: string }): void {
    this.locName.set(v.name);
    this.locPath.set(v.path);
    this.locPrevious.set(v.name);
    this.locError.set("");
  }

  protected cancelLocation(): void {
    this.locName.set("");
    this.locPath.set("");
    this.locPrevious.set(null);
    this.locError.set("");
  }

  protected async saveLocation(): Promise<void> {
    try {
      await this.item().save(this.locName(), this.locPath(), this.locPrevious());
      this.cancelLocation();
    } catch (err) {
      this.locError.set(commandErrorMessage(err));
    }
  }

  protected async removeLocation(name: string): Promise<void> {
    try {
      await this.item().remove(name);
      if (this.locPrevious() === name) this.cancelLocation();
      else this.locError.set("");
    } catch (err) {
      this.locError.set(commandErrorMessage(err));
    }
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
