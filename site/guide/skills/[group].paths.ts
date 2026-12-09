import { GROUPS, page, type Group } from "../../skill-catalog";

export default {
  paths: () =>
    (Object.keys(GROUPS) as Group[]).map((group) => ({
      params: { group, title: GROUPS[group].title },
      content: page(group),
    })),
};
