import { Component, EventEmitter, Output } from "@angular/core";
import { HxButton, HxMessage } from "@gravionlabs/helix-ui";

/** A file that changed on disk while it was edited: reload it, or keep the edits. */
@Component({
  selector: "app-edit-conflict",
  imports: [HxButton, HxMessage],
  templateUrl: "./edit-conflict.component.html",
  styleUrl: "./edit-conflict.component.css",
})
export class EditConflictComponent {
  // `@Output` (not `output()`) so the bindings also work in the JIT-compiled tests.
  @Output() readonly reload = new EventEmitter<void>();
  @Output() readonly keep = new EventEmitter<void>();
}
