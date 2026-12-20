// The commands of the demo backend with a fixed answer (#400): what the app asks for and gets the
// same each time. `demo.ts` registers them with `DemoBackend.fixed`.
import type { Fixed } from "../kit/backend";
import { VAULT } from "./data";

export const FIXED: Fixed = {
  take_pending_file: null,
  take_pending_export: null,
  finish_export: null,
  read_appearance: [],
  appearance_dir: "/demo/config",
  read_vault_bookmarks: null,
  write_vault_bookmarks: null,
  set_menu_shortcuts: 0,
  find_vault_root: VAULT,
  find_wiki_root: VAULT,
  obsidian_settings: [],
  import_obsidian_settings: { written: [], sources: [], warnings: [] },
  link_format: "shortest",
  new_note_location: { location: "root", folder: "" },
  template_folder: null,
  daily_notes_config: { folder: "Daily", format: "YYYY-MM-DD", template: null },
  last_vault_operation: null,
  is_utf8_file: true,
  conflict_pair: null,
  watch_file: null,
  watch_roots: null,
  read_data_uri: null,
  read_bundled_data_uri: null,
  index_start: null,
  related_notes: [],
  unlinked_mentions: [],
  git_provider_available: false,
  // The commands of the phone (#1741): the store screenshots run the demo as an iPhone. Its
  // Documents folder holds the demo vault, and nothing shared waits for a vault (#1537).
  device_vaults: [VAULT],
  share_queue_pending: 0,
};
