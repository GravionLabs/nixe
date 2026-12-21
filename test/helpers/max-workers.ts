import { availableParallelism } from "node:os";

// #1807: without a cap Vitest starts `cores - 1` fork workers (15 on 16 cores), each with Angular and often jsdom
// loaded. Several agent sessions running `vitest run` at once filled the memory of the machine. Outside CI the cap is
// the one of `pnpm check:changed` (scripts/check-changed.mts): half the cores, at most 4. CI keeps Vitest's default.
// Vitest itself reads `VITEST_MAX_WORKERS` (a whole number) and lets it win over this value.
export function maxWorkers(
  env: NodeJS.ProcessEnv = process.env,
  cores: number = availableParallelism(),
): number | undefined {
  if (env.CI) return undefined;
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}
