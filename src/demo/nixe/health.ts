import type { HealthReport } from "../../app/core/file/backend";

/** The health report of the demo vault: it has no problems. */
export const EMPTY_HEALTH: HealthReport = {
  brokenLinks: [],
  missingAnchors: [],
  orphans: [],
  duplicates: [],
  unusedAttachments: [],
  largeAttachments: [],
};
