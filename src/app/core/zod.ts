/**
 * Zod for the app: import `z` from here, never from `zod`. `jitless` is set before the first schema is
 * built, because Zod otherwise probes for `eval` with `new Function("")`: the CSP of the built app
 * blocks it, and the web view reports a violation although Zod catches the error (#1950).
 */
import { z } from "zod";

z.config({ jitless: true });

export { z };
