import type { SkipReason } from "@/db/schema";

/** UI copy. The product UI is Spanish; these strings match the existing step list. */
export function skipReasonLabel(reason: SkipReason | undefined): string {
  switch (reason) {
    case "touch":
      return "no aplica en este viewport (hover en touch)";
    case "absent":
      return "no se reprodujo en esta pasada: se conserva para no esconder una regresión";
    case "unactionable":
      return "el control existe pero la acción no se pudo aplicar: no se declara resuelto";
    case "unverified":
      return "no se re-probó en esta pasada: no prueba nada";
    case "not-safe":
      return "no se clickea: submit, formulario o léxico destructivo";
    case "budget":
      return "cortado por presupuesto";
    case "repeat":
      return "serie cortada: el foco no cambió dos veces seguidas";
    case "not-applicable":
      return "no aplica: la página no tiene controles enfocables";
    case "navigation":
      return "navegó fuera de la ruta: el censo quedó invalidado y se volvió";
    default:
      return "omitido";
  }
}

/** What the Tab series found, in the words the step list already uses. */
export function focusFindingLabel(activeSelector: string | null): string {
  if (!activeSelector || activeSelector === "body") return "el foco no cae en un control";
  return `foco en ${activeSelector}`;
}
