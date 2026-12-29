/** The texts of a base that its component builds from state; each looks up its text when called. */
export const baseText = {
  name: (): string => $localize`:@@base.name:Base`,
  viewDefault: (index: number): string => $localize`:@@base.view.default:View ${index + 1}:number:`,
  addColumn: (): string => $localize`:@@base.column.add:Add column`,
  filter: (): string => $localize`:@@base.column.filter:Filter`,
  noColumns: (): string => $localize`:@@base.column.none:No more columns`,
  yes: (): string => $localize`:@@base.cell.yes:Yes`,
  no: (): string => $localize`:@@base.cell.no:No`,
  noValue: (): string => $localize`:@@base.group.noValue:No value`,
  cellLabel: (column: string, note: string): string =>
    $localize`:@@base.cell.label:${column}:column: of ${note}:note:`,
  cellFailed: (cell: string, reason: string): string =>
    $localize`:@@base.cell.failed:${cell}:cell: was not changed: ${reason}:reason:`,
  moveTo: (): string => $localize`:@@base.card.moveTo:Move to`,
  cardMenu: (card: string): string => $localize`:@@base.card.menu:Menu of ${card}:card:`,
  moved: (note: string, column: string): string =>
    $localize`:@@base.card.moved:${note}:note: moved to ${column}:column:`,
  moveFailed: (note: string, reason: string): string =>
    $localize`:@@base.card.moveFailed:${note}:note: was not moved: ${reason}:reason:`,
  undoFailed: (note: string, reason: string): string =>
    $localize`:@@base.card.undoFailed:The move of ${note}:note: was not undone: ${reason}:reason:`,
  changedSince: (): string =>
    $localize`:@@base.card.changedSince:the property was changed again in between.`,
  outsideVault: (): string =>
    $localize`:@@base.error.outsideVault:Bases outside the open vault are not supported yet.`,
  indexUnavailable: (): string =>
    $localize`:@@base.error.indexUnavailable:The vault index is not available.`,
  notFound: (note: string): string =>
    $localize`:@@base.error.notFound:Base not found: ${note}:note:`,
  viewNotFound: (view: string, note: string | null | undefined): string =>
    $localize`:@@base.error.viewNotFound:View not found: ${view}:view: in ${note}:note:`,
};
