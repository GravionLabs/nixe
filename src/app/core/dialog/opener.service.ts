import { Injectable } from "@angular/core";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Opens things outside the app. No logic of its own, so a spec provides `OpenerFake` instead. */
@Injectable({ providedIn: "root" })
export class OpenerService {
  openUrl(url: string | URL, openWith?: Parameters<typeof openUrl>[1]): Promise<void> {
    return openUrl(url, openWith);
  }
}
