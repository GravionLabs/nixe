/**
 * What `fake-backend.ts` must not accept. Specs are not type-checked, this file is
 * (`tsconfig.app.json`): an unused `@ts-expect-error` fails the check. Nothing imports it.
 */
import type { BackendAnswers } from "./fake-backend";

// @ts-expect-error: `backend` has no method of this name.
export const wrongName: BackendAnswers = { pathExist: async () => true };

// @ts-expect-error: `pathExists` answers a boolean.
export const wrongResult: BackendAnswers = { pathExists: async () => "yes" };
