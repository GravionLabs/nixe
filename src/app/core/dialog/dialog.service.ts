import { Injectable } from "@angular/core";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import type {
  ConfirmDialogOptions,
  OpenDialogOptions,
  OpenDialogReturn,
  SaveDialogOptions,
} from "@tauri-apps/plugin-dialog";

/** The native dialogs. No logic of its own, so a spec provides `DialogFake` instead. */
@Injectable({ providedIn: "root" })
export class DialogService {
  /** True when the user confirms. */
  ask(message: string, options?: string | ConfirmDialogOptions): Promise<boolean> {
    return ask(message, options);
  }

  /** The chosen path, or paths with `multiple`; null when the user cancels. */
  open<T extends OpenDialogOptions>(options?: T): Promise<OpenDialogReturn<T>> {
    return open(options);
  }

  /** The path to write to; null when the user cancels. */
  save(options?: SaveDialogOptions): Promise<string | null> {
    return save(options);
  }
}
