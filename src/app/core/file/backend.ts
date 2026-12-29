/**
 * The Tauri commands and their types, split by topic (`backend-*.ts`). Every name is re-exported
 * here, so `import … from "…/backend"` keeps working.
 */
export * from "./backend-vault";
export * from "./backend-graph";
export * from "./backend-index";
export * from "./backend-review";
export * from "./backend-git";
export * from "./backend-app";

import { vaultBackend } from "./backend-vault";
import { indexBackend } from "./backend-index";
import { reviewBackend } from "./backend-review";
import { gitBackend } from "./backend-git";
import { appBackend } from "./backend-app";

export const backend = {
  ...vaultBackend,
  ...indexBackend,
  ...reviewBackend,
  ...gitBackend,
  ...appBackend,
};
