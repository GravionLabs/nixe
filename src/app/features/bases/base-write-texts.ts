import type { BaseEditRefusal } from "./base-edit-types";

/** What a write of the tab changes in the base. */
export type Written = "column" | "order" | "sort" | "filter" | "view";

export function notWritten(reason: string, what: Written): string {
  if (what === "order")
    return $localize`:@@base.order.failed:The columns were not changed: ${reason}:reason:`;
  if (what === "view")
    return $localize`:@@base.view.failed:The view was not changed: ${reason}:reason:`;
  if (what === "filter")
    return $localize`:@@base.filter.failed:The filter was not saved: ${reason}:reason:`;
  return what === "column"
    ? $localize`:@@base.column.failed:The column was not added: ${reason}:reason:`
    : $localize`:@@base.sort.failed:The sort was not saved: ${reason}:reason:`;
}

export function changedOnDisk(what: Written): string {
  if (what === "order")
    return $localize`:@@base.order.changedOnDisk:This base changed on disk, so the columns were not changed. The view shows the new version; change the columns again.`;
  if (what === "view")
    return $localize`:@@base.view.changedOnDisk:This base changed on disk, so the view was not changed. The view shows the new version; change it again.`;
  if (what === "filter")
    return $localize`:@@base.filter.changedOnDisk:This base changed on disk, so the filter was not saved. The view shows the new version; change the filter again.`;
  return what === "column"
    ? $localize`:@@base.column.changedOnDisk:This base changed on disk, so the column was not added. The view shows the new version; add the column again.`
    : $localize`:@@base.sort.changedOnDisk:This base changed on disk, so the sort was not saved. The view shows the new version; sort again.`;
}

/** Why the writer of the file refused an edit. */
export function refusedText(reason: BaseEditRefusal, what: Written): string {
  return what === "order"
    ? reason === "invalid"
      ? $localize`:@@base.order.invalid:The YAML of this base is not valid, so the columns were not changed. Fix it with Edit base.`
      : $localize`:@@base.order.unsupported:This base is written in a form that cannot be changed here safely, so the columns were not changed. Change them with Edit base.`
    : what === "view"
      ? reason === "invalid"
        ? $localize`:@@base.view.invalid:The YAML of this base is not valid, so the view was not changed. Fix it with Edit base.`
        : $localize`:@@base.view.unsupported:This base is written in a form that cannot be changed here safely, so the view was not changed. Change it with Edit base.`
      : what === "filter"
        ? reason === "invalid"
          ? $localize`:@@base.filter.invalid:The YAML of this base is not valid, so the filter was not saved. Fix it with Edit base.`
          : $localize`:@@base.filter.unsupported:This base is written in a form that cannot be changed here safely, so the filter was not saved. Change it with Edit base.`
        : what === "column"
          ? reason === "invalid"
            ? $localize`:@@base.column.invalid:The YAML of this base is not valid, so the column was not added. Fix it with Edit base.`
            : $localize`:@@base.column.unsupported:This base is written in a form that cannot be changed here safely, so the column was not added. Add it with Edit base.`
          : reason === "invalid"
            ? $localize`:@@base.sort.invalid:The YAML of this base is not valid, so the sort was not saved. Fix it with Edit base.`
            : $localize`:@@base.sort.unsupported:This base is written in a form that cannot be changed here safely, so the sort was not saved. Change it with Edit base.`;
}
