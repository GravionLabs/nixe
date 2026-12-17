/** Mounts the properties block of the reading view in the widget of the live preview (#375). */
import type { ApplicationRef, EnvironmentInjector } from "@angular/core";
import { createComponent } from "@angular/core";

import { PropertiesComponent } from "../properties/properties.component";
import type { PropertiesActions, PropertiesHandle } from "./live-preview";

export function mountLiveProperties(
  appRef: ApplicationRef,
  injector: EnvironmentInjector,
  el: HTMLElement,
  source: string,
  actions: PropertiesActions,
  failed: (message: string) => void,
): PropertiesHandle {
  const ref = createComponent(PropertiesComponent, {
    environmentInjector: injector,
    hostElement: el,
  });
  ref.setInput("sourceText", source);
  ref.instance.edited.subscribe((next) => actions.edit(next));
  ref.instance.editSource.subscribe(() => actions.showSource());
  ref.instance.failed.subscribe(failed);
  appRef.attachView(ref.hostView);
  ref.changeDetectorRef.detectChanges();
  return {
    update: (text) => {
      ref.setInput("sourceText", text);
      ref.changeDetectorRef.detectChanges();
    },
    destroy: () => {
      appRef.detachView(ref.hostView);
      ref.destroy();
    },
  };
}
