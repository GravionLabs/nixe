import {
  Component,
  type ElementRef,
  Input,
  type OnChanges,
  ViewChild,
  inject,
} from "@angular/core";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";

import { type PluginPanel, PluginViewRegistry } from "../../core/plugins/plugin-views";

/** Sidebar: the view of a plugin. Hiding it keeps the view open; its Close button closes it. */
@Component({
  selector: "app-plugin-view",
  templateUrl: "./plugin-view.component.html",
  styleUrl: "./plugin-view.component.css",
  imports: [HxButton, HxTooltip],
})
export class PluginViewComponent implements OnChanges {
  private readonly views = inject(PluginViewRegistry);

  // Decorators, not a signal input and query: the JIT-compiled specs support only these.
  @Input({ required: true }) panel!: PluginPanel;
  @ViewChild("body", { static: true }) private readonly body!: ElementRef<HTMLElement>;

  ngOnChanges(): void {
    this.body.nativeElement.replaceChildren(this.panel.containerEl);
  }

  protected close(): void {
    this.views.closePanel(this.panel.id);
  }
}
