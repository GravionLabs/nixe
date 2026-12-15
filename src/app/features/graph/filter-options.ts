import { MAX_DEPTH, type ColorBy } from "../../core/graph/graph-core";

/** The first option of the folder and the tag filter, then one per value. */
export const filterOptions = (
  chosen: string,
  values: readonly string[],
  label: (value: string) => string = (value) => value,
) => {
  const all = chosen && !values.includes(chosen) ? [chosen, ...values] : values;
  return [
    {
      value: "",
      label: $localize`:Option of a graph filter that filters nothing@@graph.filter.all:All`,
    },
    ...all.map((value) => ({ value, label: label(value) })),
  ];
};

/** The choice of 2D or 3D. */
export const dimensionOptions = () => [
  { label: $localize`:Option that draws the graph flat@@graph.dimensions.flat:2D`, value: 2 },
  { label: $localize`:Option that draws the graph in space@@graph.dimensions.space:3D`, value: 3 },
];

/** The depths of the local graph. */
export const depthOptions = () =>
  Array.from({ length: MAX_DEPTH }, (_, i) => ({
    value: i + 1,
    label: $localize`:Option of how many links away from the note the local graph goes@@graph.local.depth:Depth ${i + 1}:depth:`,
  }));

/** The choices of *Color by*. */
export const colorOptions = (): { value: ColorBy; label: string }[] => [
  { value: "none", label: $localize`:Option that colors all nodes alike@@graph.color.none:None` },
  {
    value: "folder",
    label: $localize`:Option that colors the graph by folder@@graph.color.folder:Folder`,
  },
  { value: "tag", label: $localize`:Option that colors the graph by tag@@graph.color.tag:Tag` },
  {
    value: "root",
    label: $localize`:Option that colors the graph by folder of the workspace@@graph.color.root:Root`,
  },
];
