import type { SkipReason } from "@/db/schema";

/** UI copy. The product UI is Spanish; these strings match the existing step list. */
export function skipReasonLabel(reason: SkipReason | undefined): string {
  switch (reason) {
    case "touch":
      return "no aplica en este viewport (hover en touch)";
    case "absent":
      return "selector ausente: se conserva para no esconder una regresión";
    case "not-safe":
      return "no se clickea: no es un click seguro";
    case "budget":
      return "cortado por presupuesto";
    default:
      return "omitido";
  }
}
