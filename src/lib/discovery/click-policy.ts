/**
 * Decides whether an automatic click is allowed. The lexicon is a filter, not a
 * permission: anything that does not match an allow-rule is not clicked.
 *
 * This module is pure. It must not import a model client.
 */

export const DESTRUCTIVE_WORDS = [
  "borrar",
  "eliminar",
  "quitar",
  "vaciar",
  "delete",
  "remove",
  "drop",
  "pagar",
  "comprar",
  "purchase",
  "buy",
  "pay",
  "checkout",
  "confirmar",
  "enviar",
  "submit",
  "logout",
  "sign out",
  "signout",
  "cerrar sesión",
  "cerrar sesion",
  "unsubscribe",
] as const;

export interface ClickTarget {
  tag: string;
  type?: string | null;
  inForm: boolean;
  accessibleName?: string | null;
  id?: string | null;
  testId?: string | null;
  href?: string | null;
  target?: string | null;
  formaction?: string | null;
  role?: string | null;
  ariaExpanded?: string | null;
  ariaHaspopup?: string | null;
  popoverTarget?: string | null;
  disabled?: boolean;
  hidden?: boolean;
  /** Page origin, used to reject a formaction that leaves the app. */
  pageOrigin?: string | null;
}

export type ClickDecision =
  | { click: true; toggle?: boolean }
  | { click: false; reason: "not-safe" | "unclassified" };

/**
 * Identifiers are not prose: `deleteAccount` has no separator between the verb
 * and the noun, so a word-boundary regex never sees `delete`. Splitting camelCase
 * and collapsing any run of non-alphanumerics to one space gives the lexicon the
 * same shape for `deleteAccount`, `delete_account` and `delete-account`.
 */
function normalizeForLexicon(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function hasDestructiveLexicon(value: string | null | undefined): boolean {
  const hay = normalizeForLexicon(value ?? "");
  if (!hay) return false;
  const padded = ` ${hay} `;
  return DESTRUCTIVE_WORDS.some((word) => padded.includes(` ${normalizeForLexicon(word)} `));
}

function lexiconHit(target: ClickTarget): boolean {
  return [target.accessibleName, target.id, target.testId].some((value) => hasDestructiveLexicon(value));
}

function formactionLeavesOrigin(target: ClickTarget): boolean {
  const action = (target.formaction ?? "").trim();
  if (!action) return false;
  if (action.startsWith("mailto:") || action.startsWith("tel:") || action.startsWith("javascript:")) return true;
  try {
    const resolved = new URL(action, target.pageOrigin ?? "http://localhost");
    if (target.pageOrigin && resolved.origin !== target.pageOrigin) return true;
  } catch {
    return true;
  }
  // A formaction is a submit, even when it stays on the same origin.
  return true;
}

function isExplicitButton(target: ClickTarget): boolean {
  return target.tag === "button" && (target.type ?? "").toLowerCase() === "button";
}

function isDisclosure(target: ClickTarget): boolean {
  return Boolean(target.ariaExpanded || target.ariaHaspopup || target.popoverTarget);
}

function isHashAnchor(target: ClickTarget): boolean {
  const href = (target.href ?? "").trim();
  return (target.tag === "a" || target.role === "link") && href.startsWith("#") && !href.startsWith("#/");
}

/**
 * Checkbox, radio and switch are allowed only because a second click can put
 * them back: the runtime verifies the value was restored before keeping the
 * probe, and reports the control as unsafe when it was not.
 */
function isToggle(target: ClickTarget): boolean {
  const type = (target.type ?? "").toLowerCase();
  const role = (target.role ?? "").toLowerCase();
  return type === "checkbox" || type === "radio" || role === "switch" || role === "checkbox" || role === "radio";
}

export function classifyClick(target: ClickTarget): ClickDecision {
  if (target.disabled || target.hidden) return { click: false, reason: "not-safe" };
  if (lexiconHit(target)) return { click: false, reason: "not-safe" };

  const type = (target.type ?? "").toLowerCase();
  const href = (target.href ?? "").trim().toLowerCase();
  const targetAttr = (target.target ?? "").toLowerCase();

  if (type === "file" || type === "submit" || type === "reset") return { click: false, reason: "not-safe" };
  if (target.tag === "button" && !type && target.inForm) return { click: false, reason: "not-safe" };
  if (formactionLeavesOrigin(target)) return { click: false, reason: "not-safe" };
  if (targetAttr === "_blank" || href.startsWith("mailto:") || href.startsWith("tel:")) {
    return { click: false, reason: "not-safe" };
  }
  if (isToggle(target)) return { click: true, toggle: true };
  if (href && !href.startsWith("#")) return { click: false, reason: "not-safe" };

  if (isExplicitButton(target)) return { click: true };
  if (target.tag === "summary") return { click: true };
  if (isDisclosure(target)) return { click: true };
  if (isHashAnchor(target)) return { click: true };

  return { click: false, reason: "unclassified" };
}

/** Reads the opening tag that owns a mapped selector, so the mapper can refuse before generating a click. */
export function findOpeningTag(selector: string, sources: string[]): string | null {
  const testId = selector.match(/data-testid=["']([^"']+)["']/)?.[1];
  const id = selector.match(/#([A-Za-z][\w-]*)/)?.[1];
  const needles = [testId ? `data-testid="${testId}"` : null, testId ? `data-testid='${testId}'` : null, id ? `id="${id}"` : null, id ? `id='${id}'` : null].filter(
    (needle): needle is string => Boolean(needle)
  );
  if (needles.length === 0) return null;

  for (const source of sources) {
    for (const needle of needles) {
      const at = source.indexOf(needle);
      if (at < 0) continue;
      const start = source.lastIndexOf("<", at);
      const end = source.indexOf(">", at);
      if (start < 0 || end < 0) continue;
      return source.slice(start, end + 1);
    }
  }
  return null;
}

function tagIsInsideForm(source: string, tagStart: number): boolean {
  const before = source.slice(0, tagStart);
  const formOpen = before.lastIndexOf("<form");
  if (formOpen < 0) return false;
  const formClose = before.lastIndexOf("</form");
  return formClose < formOpen;
}

export function classifySourceClick(selector: string, sources: string[]): ClickDecision {
  let opening: string | null = null;
  let insideForm = false;
  const testId = selector.match(/data-testid=["']([^"']+)["']/)?.[1];
  const id = selector.match(/#([A-Za-z][\w-]*)/)?.[1];
  const needles = [testId ? `data-testid="${testId}"` : null, id ? `id="${id}"` : null].filter(
    (needle): needle is string => Boolean(needle)
  );

  for (const source of sources) {
    for (const needle of needles) {
      const at = source.indexOf(needle);
      if (at < 0) continue;
      const start = source.lastIndexOf("<", at);
      const end = source.indexOf(">", at);
      if (start < 0 || end < 0) continue;
      opening = source.slice(start, end + 1);
      insideForm = tagIsInsideForm(source, start);
      break;
    }
    if (opening) break;
  }

  if (!opening) return { click: false, reason: "unclassified" };
  const tag = /^<\s*([a-zA-Z0-9-]+)/.exec(opening)?.[1]?.toLowerCase() ?? "";
  const attr = (name: string) => opening!.match(new RegExp(`${name}=["']([^"']*)["']`, "i"))?.[1] ?? null;
  return classifyClick({
    tag,
    type: attr("type"),
    inForm: insideForm,
    accessibleName: attr("aria-label") ?? attr("title"),
    id: attr("id"),
    testId: attr("data-testid"),
    href: attr("href"),
    target: attr("target"),
    formaction: attr("formaction"),
    role: attr("role"),
    ariaExpanded: attr("aria-expanded"),
    ariaHaspopup: attr("aria-haspopup"),
    popoverTarget: attr("popovertarget"),
    disabled: /\sdisabled(\s|=|>|$)/i.test(opening),
    hidden: /\shidden(\s|=|>|$)/i.test(opening),
  });
}
