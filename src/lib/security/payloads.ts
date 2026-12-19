/**
 * Versioned, benign XSS probe corpus.
 *
 * The model never generates or executes payloads: this file is the only source
 * of probe strings. Every payload is a custom element marker with no script,
 * no event handler, no `javascript:` URL and no external callback. The marker
 * is inert CSS/HTML: if the app reflects it unescaped, the DOM gets an unknown
 * element `qa-xss-probe-<nonce>` and we can measure that without executing JS.
 */
export const SECURITY_PAYLOAD_VERSION = "2026-12-19.1";

export const XSS_MARKER_PREFIX = "qa-xss-probe-";

export const XSS_PAYLOAD_TEMPLATES = [
  "<" + XSS_MARKER_PREFIX + "{nonce}>",
  "\"><" + XSS_MARKER_PREFIX + "{nonce}>",
  "'><" + XSS_MARKER_PREFIX + "{nonce}>",
] as const;

/** Builds the fixed payload corpus for one nonce (letters/digits only). */
export function buildXssPayloads(nonce: string): string[] {
  const safeNonce = nonce.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "probe";
  return XSS_PAYLOAD_TEMPLATES.map((template) => template.replace("{nonce}", safeNonce));
}

export function xssMarkerTag(nonce: string): string {
  const safeNonce = nonce.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "probe";
  return `${XSS_MARKER_PREFIX}${safeNonce}`;
}

/** Static assertion used by tests and docs: no active payload in the corpus. */
export function payloadIsBenign(payload: string): boolean {
  return !/<script|\son[a-z]+\s*=|javascript:|https?:\/\//i.test(payload);
}
