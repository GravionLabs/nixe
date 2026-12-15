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
