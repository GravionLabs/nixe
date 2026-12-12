import type { OnDestroy } from "@angular/core";
import { Component, computed, effect, inject, output, untracked } from "@angular/core";
import { HxDrawer, HxSelectButton } from "@gravionlabs/helix-ui";

import { countText, readingTime } from "../../core/editor/text-stats";
import { DocumentService } from "../../core/file/document.service";
import { BacklinksService } from "../../core/index/backlinks.service";
import { OutlineService } from "../../core/outline/outline.service";
import { BacklinksComponent } from "../backlinks/backlinks.component";
import { OutlineComponent } from "../outline/outline.component";
import { PropertiesPanelComponent } from "../properties/properties-panel.component";
import { NoteSheetService } from "./note-sheet.service";
import type { NoteSheetView } from "./note-sheet.service";

/**
 * The sheet of the open note on a phone (#1406): from the bottom, with the outline, the links or the
 * properties (the views of the desktop's right panel) and the words, reading time and backlink count below.
 * A tap on a heading, or another note that opens, closes it.
 */
@Component({
  selector: "app-note-sheet",
  imports: [
    HxDrawer,
    HxSelectButton,
    BacklinksComponent,
    OutlineComponent,
    PropertiesPanelComponent,
  ],
  templateUrl: "./note-sheet.component.html",
  styleUrl: "./note-sheet.component.css",
})
export class NoteSheetComponent implements OnDestroy {
  protected readonly sheet = inject(NoteSheetService);
  protected readonly links = inject(BacklinksService);
  private readonly doc = inject(DocumentService);
  private readonly outline = inject(OutlineService);

  readonly failed = output<string>();

  protected readonly views: { id: NoteSheetView; label: string }[] = [
    { id: "outline", label: $localize`:@@app.panel.tab.outline:Outline` },
    { id: "links", label: $localize`:@@app.panel.tab.links:Links` },
    { id: "properties", label: $localize`:@@app.panel.tab.properties:Properties` },
  ];

  /** Counted from the text of the editor while it is open, so unsaved edits show. */
  protected readonly stats = computed(() =>
    countText(this.outline.editorText() ?? this.doc.content()),
  );
  protected readonly readingTime = readingTime;

  constructor() {
    // A note that opens, from a link of the sheet for one, closes it.
    effect(() => {
      this.doc.path();
      untracked(() => this.sheet.close());
    });
    // The links view reads the lists only while it is shown; the count needs them in every view.
    effect(() => {
      this.links.key();
      if (this.sheet.visible()) untracked(() => void this.links.refresh());
    });
  }

  ngOnDestroy(): void {
    // A layout without this sheet (a wider window) must not bring it back open later.
    this.sheet.close();
  }
}
