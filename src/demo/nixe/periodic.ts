// The weekly and monthly notes of the demo vault (#2111), with the default formats of the core.
import type { Answers } from "../kit/backend";

export function demoPeriodicNotes(): Answers {
  return {
    periodic_notes_config: (a) => ({
      folder: "Daily",
      format: a?.["period"] === "week" ? "gggg-[W]ww" : "YYYY-MM",
      template: null,
    }),
  };
}
