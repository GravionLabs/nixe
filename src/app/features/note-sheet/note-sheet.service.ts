import { Injectable, signal } from "@angular/core";

/** The view of the note sheet: one at a time. */
export type NoteSheetView = "outline" | "links" | "properties";

/** The note sheet of the phone layout (#1406): opened by the note button of the note bar. */
@Injectable({ providedIn: "root" })
export class NoteSheetService {
  readonly visible = signal(false);
  /** The view shown; it stays for the next time the sheet opens. */
  readonly view = signal<NoteSheetView>("outline");

  open(): void {
    this.visible.set(true);
  }

  close(): void {
    this.visible.set(false);
  }
}
