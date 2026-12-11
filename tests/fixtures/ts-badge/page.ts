/**
 * Fuente TypeScript del fixture: existe para que el proyecto tenga algo que
 * compilar. El defecto que el reparador debe cerrar vive en `style.css`, pero
 * el gate de compilación necesita un `tsconfig.json` y un `tsc` local para
 * poder aprobar un parche en vez de saltearse la verificación.
 */

export interface Purchase {
  id: string;
  total: number;
  currency: "ARS" | "USD";
}

export function formatTotal(purchase: Purchase): string {
  const amount = purchase.total.toFixed(2);
  return purchase.currency === "USD" ? `US$ ${amount}` : `$ ${amount}`;
}

export function canSettle(purchase: Purchase): boolean {
  return Number.isFinite(purchase.total) && purchase.total > 0;
}
