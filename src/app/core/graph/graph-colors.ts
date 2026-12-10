import { GROUP_COLORS } from "./graph-core";
import type { GraphColors } from "./graph-renderer";

/** The colors of the `--nixe-graph-*` variables, resolved at `host` by the browser. */
export function graphColors(host: HTMLElement): GraphColors {
  const probe = host.ownerDocument.createElement("span");
  probe.hidden = true;
  host.append(probe);
  const read = (name: string) => {
    probe.style.color = `var(--nixe-graph-${name})`;
    return getComputedStyle(probe).color;
  };
  const colors = {
    background: read("background"),
    node: read("node"),
    edge: read("edge"),
    accent: read("accent"),
    groups: Array.from({ length: GROUP_COLORS }, (_, i) => read(`group-${i + 1}`)),
  };
  probe.remove();
  return colors;
}
