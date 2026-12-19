import path from "node:path";

/**
 * File fixture for the SAST rules. The healthy twin reads from the
 * environment and uses textContent; nothing here should be reported.
 */
export const apiKey = process.env.API_KEY ?? "";

export function renderSearch(query: string): string {
  const q = query;
  return `<div class="results">${q.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch))}</div>`;
}

export function safeSink(element: HTMLElement, value: string): void {
  element.textContent = value;
}

export const examplePath = path.join("safe", "value");
