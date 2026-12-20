// Deliberate violations of nixe/no-module-level-localize (#1634), and the lazy forms it allows.
export const moduleTable = { a: $localize`:@@probe.table:table` };

export const invoked = (() => $localize`:@@probe.invoked:invoked`)();

export class LocalizeProbe {
  static readonly shared = $localize`:@@probe.static:static`;

  readonly own = $localize`:@@probe.field:field`;

  text(): string {
    return $localize`:@@probe.method:method`;
  }
}

export function lazy(): string {
  return $localize`:@@probe.function:function`;
}

export const lazyArrow = (): string => $localize`:@@probe.arrow:arrow`;
