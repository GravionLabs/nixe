# Graph layout (`core/graph/`)

The force layout of nodes and edges in 2 or 3 dimensions (#1226), computed by
[d3-force-3d](https://github.com/vasturiano/d3-force-3d). It does not draw and saves nothing.

| File | Role |
|---|---|
| `graph-layout.ts` | `GraphLayout`, the API of the app |
| `graph-layout-core.ts` | the pure simulation and the message protocol |
| `graph-layout.worker.ts` | the module worker: forwards the messages to the core |
| `d3-force-3d.d.ts` | the types of the used part of the package |

## Use

- `start(nodeCount, edges, dimensions)` lays out a new graph. Edges name their nodes by index; self-links and indexes out of range are ignored. An optional placement (x, y, z per node, `NaN` for none) says where nodes start; a node whose entry of `fixed` is true stays there.
- `LayoutCommand` `start` takes optional `groups` (per node a number, -1 for none); `GraphLayout.groups` is what the next `start` sends, and `regroup(positions)` starts again when it changed. It gathers the notes of a group (#1479): each group with a color gets a center, on a circle (2D) or a Fibonacci sphere (3D) around the origin with a radius of 15 per root of the node count, and its notes are pulled there with `GROUP_PULL` (0.2). Notes of no group keep the pull to the origin (`ORIGIN_PULL`, 0.1); a single group sits at the origin. Without `groups` the layout is unchanged. The component passes `coloring().groups`, so *Color by* *None* turns the force off; changing *Color by* starts the layout again from the current positions with no node held.
- `positions` is a `Float32Array` with x, y, z per node (z is 0 in 2D), all 0 until the first batch.
- `subscribe(listener)` reports `tick` after each batch of 5 ticks and `rest` once the layout stands still. It returns the function that removes the listener.
- `setDimensions` lays out again from the current positions. `stop` ends the computation and the events.

The start positions come from a fixed seed, so the same graph gets the same layout. Every command has
a run number and answers to an earlier one are dropped.

## Worker

The worker ships as a file of the app (`new Worker(new URL('./graph-layout.worker', import.meta.url))`),
because the CSP (`script-src 'self'`) blocks a `blob:` worker. `angular.json` names `tsconfig.worker.json`
as `webWorkerTsConfig` for all configurations; `tsconfig.app.json` and `tsconfig.demo.json` leave
`*.worker.ts` out, since a worker has no DOM. Where no `Worker` exists (Vitest) the core runs in the
same thread.
