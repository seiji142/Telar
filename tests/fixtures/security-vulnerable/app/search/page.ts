export const STRIPE_KEY = "sk_live_FAKE1234567ef";

export function renderSearch(query: string): string {
  const q = query;
  return `<div class="results">${q}</div>`; // query param q reflected without escaping
}

export function badSink(element: HTMLElement, value: string): void {
  element.innerHTML = value;
}
