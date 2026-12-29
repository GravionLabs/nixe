// Probe: stands in for a file of src/app/ that imports the plugins instead of the services.
import { ask } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

export const probePlugins = [ask, openUrl];
