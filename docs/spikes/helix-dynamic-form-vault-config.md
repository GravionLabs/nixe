# Spike: can HelixDynamicForm carry the vault configuration?

Issue #1093 (Feature #1089). Read on 2026-12-06 against `@gravionlabs/helix-zod` 22.16.0 (the published package, read from its tarball; not installed in Nixe). No code shipped; the prototype is throwaway.

## Question

The vault configuration (`folders` as a map of role name to a path or to an object with path and description, plus the flat keys language, templates and daily notes) should be generated from one Zod schema with `HelixDynamicForm`. Can it carry this file, and what is missing?

## Evidence and its limit

The evidence is the published `helix-zod` 22.16.0 README and its bundled source (`fesm2022/gravionlabs-helix-zod.mjs`). **No runtime prototype was run**: Nixe has no `node_modules` in this worktree, and a rendered form needs the Angular app and the Helix styles. So the answers below are read from the code, not observed in a browser. The form PBI should confirm them with a 30-minute throwaway before the form is planned in detail.

## Answers

### 1. Can it render and validate a list or map with add and remove, a union, and a folder-picker widget?

| Need | Result | Source |
|---|---|---|
| List of entries (role, folder, description) with add and remove | **Yes**, as `z.array(z.object(...))`: widget `array` with add and remove UI; `addLabel` and `removeLabel` are metadata keys | README, widget table |
| Map of role name to entry | **No.** `z.record()` / `z.map()` have no mapping. The bundle switches on the def type and returns no widget for them; in dev mode it throws ("has no automatic widget mapping") | bundle, `zodToFieldDescriptors` |
| Union of path (string) or object (path and description) | **No, not as a plain union.** Only `z.discriminatedUnion()` maps to `union` (the bundle returns `null` for a union without a discriminator). A plain `z.union([z.string(), z.object(...)])` needs a `widget` override | bundle, line 303 |
| Field with a folder picker as a custom widget | **Yes.** `provideHelixDynamicForms({ widgets: [{ widget: 'folderPicker', component }] })` plus `helixMeta(..., { widget: 'folderPicker' })`. A custom widget extends `HelixFieldWidgetBase` | README, "Custom widgets" |
| Validation of the entries | **Yes**, through `validateStandardSchema` on the whole schema; `.refine(..., { path })` errors route to their field | README, quick start |

So the form can carry the **flat keys** (language, templates, daily notes) and a **list** of role entries. It cannot carry the role **map** or the **union** without custom work.

### 2. What is missing, and is it a small addition to helix-zod?

- A map widget for `z.record(z.string(), schema)`: add and remove of keyed entries. This is a real addition, not a one-liner (keys must be unique, and the key is an editable field, not a list index). A fair size for one issue in GravionLabs/helix.
- A union without discriminator (`z.union` of path or object) with a variant switcher: small if the variant is a discriminator the schema adds, otherwise the same as the map.
- The folder picker widget: a Nixe-side custom widget, not a helix-zod gap. It needs the Tauri dialog (`@tauri-apps/plugin-dialog`, already a dependency).

**Recommendation:** do not force the role table into `HelixDynamicForm` in its current shape. Build the role table by hand (a list of rows, which the form's array widget or a custom table can render), and use the generated form only for the flat keys. This is a reason, not a verdict on helix-zod: the map is the one gap that matters, and it is a feature request, not a blocker for the vault configuration.

### 3. What do `helix-zod` and its peer `helix-shell` add to the bundle of Nixe?

- `@gravionlabs/helix-zod` 22.16.0: one runtime dependency (`tslib`), `sideEffects: false`. Its peers are `@angular/*` >= 22 (Nixe has 22.3), `@gravionlabs/helix-ui` (Nixe has 22.12), `@gravionlabs/helix-shell` >= 22 (**not** in Nixe's `package.json` today) and `zod` ^4 (**not** in Nixe today).
- So adoption adds two packages: `helix-zod` itself, `zod` and `helix-shell`. The size of the added code was **not measured** (no build was run). Measure it with `pnpm build` before adopting.
- **iOS:** not checked. The bundle is pure JavaScript with no native code, so no iOS-specific risk is visible from the package. The iOS build of the Tauri app has not been run with the packages; this needs the iOS toolchain (`docs/ios.md`).

### 4. Recommendation

- Keep the vault configuration form **hand-built for the role table** and generated only for the flat keys, or wait for the map widget.
- Follow-up issues in GravionLabs/helix, to be filed (not filed in this run; filing is an outward action):
  1. `helix-zod`: a map widget for `z.record()` (keyed add and remove).
  2. `helix-zod`: a union widget for a non-discriminated `z.union()` (variant switcher).
- The form PBI of Feature #1089 must be updated with this result (not done in this run).

## Out of scope

- Shipping any form.
- The folder picker itself.
