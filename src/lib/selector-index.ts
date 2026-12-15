/**
 * Source index for the selector → file:line lookup.
 *
 * The mapper used a regex over `<tag ...>` to find stable selectors. That regex
 * stopped at the first `>`, so a JSX element with an arrow function before the
 * attribute (`<button onClick={() => setOpen(true)} data-testid="buy">`) lost
 * its selector and never got a source line. A real JSX element carries arrow
 * functions, comparisons and strings with `>` in them, so the tag is scanned
 * instead: quotes and `{ ... }` nesting are tracked until the closing `>` at
 * depth zero.
 *
 * The index is cached by the SHA-256 of the file content plus its route: the
 * same untouched file is not scanned again on every re-map, and an edited file
 * misses the cache because its hash changed.
 */

import { createHash } from "node:crypto";
import type { ExtractedSelector } from "@/db/schema";

/** Upper bound on stable selectors kept per file. */
const MAX_SELECTORS_PER_FILE = 60;

export interface ScannedTag {
  /** Lowercased tag name. */
  element: string;
  /** Everything between the tag name and the closing `>`. */
  attrs: string;
  /** 1-based line where the opening `<` sits. */
  line: number;
}

const SELECTOR_TAGS: ReadonlySet<string> = new Set([
  "input",
  "button",
  "form",
  "select",
  "textarea",
  "a",
  "div",
  "span",
  "section",
]);

/** One pass over the content; line numbers are tracked while scanning. */
export function scanTags(content: string, allowed: ReadonlySet<string>): ScannedTag[] {
  const tags: ScannedTag[] = [];
  let line = 1;
  let index = 0;
  const length = content.length;

  while (index < length) {
    const char = content[index];
    if (char === "\n") {
      line += 1;
      index += 1;
      continue;
    }
    // HTML comments are prose, not markup: a commented example tag is not an
    // element. Skipping them keeps the line numbers of everything after them.
    if (content.startsWith("<!--", index)) {
      const end = content.indexOf("-->", index + 4);
      const stop = end < 0 ? length : end + 3;
      for (let cursor = index; cursor < stop; cursor += 1) {
        if (content.charCodeAt(cursor) === 10) line += 1;
      }
      index = stop;
      continue;
    }
    if (char !== "<") {
      index += 1;
      continue;
    }

    const nameMatch = /^<([A-Za-z][A-Za-z0-9-]*)/.exec(content.slice(index, index + 40));
    if (!nameMatch) {
      index += 1;
      continue;
    }
    const element = nameMatch[1].toLowerCase();
    const nameEnd = index + 1 + nameMatch[1].length;
    const next = content[nameEnd];
    // `<article>` must not be read as `<a>`: a tag name is followed by space,
    // `/` or `>` (or ends the file).
    if (!allowed.has(element) || (next !== undefined && !/[\s/>]/.test(next))) {
      index += 1;
      continue;
    }

    const tagStartLine = line;
    let cursor = nameEnd;
    let depth = 0;
    let quote: string | null = null;
    let closed = false;
    for (; cursor < length; cursor += 1) {
      const ch = content[cursor];
      if (ch === "\n") line += 1;
      if (quote) {
        if (ch === "\\") {
          cursor += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") {
        depth += 1;
        continue;
      }
      if (ch === "}") {
        if (depth > 0) depth -= 1;
        continue;
      }
      if (ch === ">" && depth === 0) {
        closed = true;
        break;
      }
    }
    if (!closed) break;

    tags.push({ element, attrs: content.slice(nameEnd, cursor), line: tagStartLine });
    index = cursor + 1;
  }

  return tags;
}

export function getHeuristicFill(fieldType: string, identifier: string): {
  value: string;
  rule: string;
} {
  const key = `${fieldType} ${identifier}`.toLowerCase();
  if (key.includes("email") || key.includes("correo")) {
    return { value: "qa.cliente@tiendanorte.dev", rule: "heuristica:email-rfc5322" };
  }
  if (key.includes("password") || key.includes("clave") || key.includes("pass")) {
    return { value: "QaSegura#2026", rule: "heuristica:password-fuerte" };
  }
  if (key.includes("coupon") || key.includes("cupon") || key.includes("promo")) {
    return { value: "VERANO20", rule: "heuristica:cupon-activo" };
  }
  if (key.includes("zip") || key.includes("postal") || key.includes("cp")) {
    return { value: "28001", rule: "heuristica:codigo-postal-5d" };
  }
  if (key.includes("dni") || key.includes("doc") || key.includes("rut")) {
    return { value: "48291034K", rule: "heuristica:documento-id" };
  }
  if (key.includes("tel") || key.includes("phone") || key.includes("movil")) {
    return { value: "+34 612 345 678", rule: "heuristica:telefono-e164" };
  }
  if (key.includes("date") || key.includes("fecha") || key.includes("slot")) {
    return { value: "2026-06-15", rule: "heuristica:fecha-habil-futura" };
  }
  if (key.includes("amount") || key.includes("subtotal") || key.includes("price") || key.includes("monto")) {
    return { value: "1000", rule: "heuristica:monto-monetario" };
  }
  if (key.includes("rate") || key.includes("iva") || key.includes("tax")) {
    return { value: "0.21", rule: "heuristica:tasa-impositiva" };
  }
  if (key.includes("search") || key.includes("buscar") || key.includes("filter")) {
    return { value: "Auriculares", rule: "heuristica:busqueda-catalogo" };
  }
  if (key.includes("address") || key.includes("direccion")) {
    return { value: "Calle Gran Vía 42, Madrid", rule: "heuristica:direccion-postal" };
  }
  if (key.includes("name") || key.includes("nombre") || key.includes("patient") || key.includes("client")) {
    return { value: "Lucía Fernández", rule: "heuristica:nombre-persona" };
  }
  return { value: "valor-qa-determinista", rule: "heuristica:texto-generico" };
}

/**
 * Turns `data-testid={`row-${id}`}` into a stable prefix selector. Returns null
 * when the attribute carries no static prefix to anchor on.
 */
function resolveDynamicAttribute(
  attrSlice: string
): { selector: string; stability: number } | null {
  const candidates = [
    { name: "data-testid", format: (prefix: string) => `[data-testid^="${prefix}"]`, stability: 74 },
    { name: "id", format: (prefix: string) => `[id^="${prefix}"]`, stability: 70 },
    { name: "name", format: (prefix: string) => `[name^="${prefix}"]`, stability: 66 },
  ];

  for (const candidate of candidates) {
    const pattern = new RegExp(`\\b${candidate.name}=\\{` + "`([^`]*)`\\}");
    const match = attrSlice.match(pattern);
    if (!match) continue;
    const staticPrefix = match[1].split("${")[0].replace(/[^\w-]+$/, "");
    if (!staticPrefix) continue;
    return { selector: candidate.format(staticPrefix), stability: candidate.stability };
  }

  return null;
}

/**
 * Deterministically extracts stable selectors from JSX/TSX/HTML source content
 * (0 AI tokens). Priority cascade: data-testid (99) > id (94) > name (88) >
 * aria-label (85) > role (80).
 */
export function extractStableSelectors(content: string, route: string): ExtractedSelector[] {
  return cachedSelectorIndex(content, route, () => buildSelectors(content, route)).map((selector) => ({
    ...selector,
  }));
}

function buildSelectors(content: string, route: string): ExtractedSelector[] {
  const results: ExtractedSelector[] = [];
  const seen = new Set<string>();

  for (const tag of scanTags(content, SELECTOR_TAGS)) {
    if (results.length >= MAX_SELECTORS_PER_FILE) break;

    const element = tag.element;
    const attrSlice = tag.attrs;

    const testId = attrSlice.match(/data-testid=["']([^"']+)["']/)?.[1];
    const id = attrSlice.match(/\bid=["']([^"']+)["']/)?.[1];
    const name = attrSlice.match(/\bname=["']([^"']+)["']/)?.[1];
    const ariaLabel = attrSlice.match(/aria-label=["']([^"']+)["']/)?.[1];
    const role = attrSlice.match(/\brole=["']([^"']+)["']/)?.[1];
    const typeAttr = attrSlice.match(/\btype=["']([^"']+)["']/)?.[1];
    const placeholder = attrSlice.match(/placeholder=["']([^"']+)["']/)?.[1];

    let selector = "";
    let strategy: ExtractedSelector["strategy"] = "css";
    let stability = 60;

    if (testId) {
      selector = `[data-testid="${testId}"]`;
      strategy = "data-testid";
      stability = 99;
    } else if (id) {
      selector = `#${id}`;
      strategy = "id";
      stability = 94;
    } else if (name) {
      selector = `${element}[name="${name}"]`;
      strategy = "name";
      stability = 88;
    } else if (ariaLabel) {
      selector = `[aria-label="${ariaLabel}"]`;
      strategy = "aria-label";
      stability = 85;
    } else if (role) {
      selector = `[role="${role}"]`;
      strategy = "role";
      stability = 80;
    } else {
      // Lists render repeated rows from a template literal, e.g.
      // data-testid={`cart-qty-${line.id}`}. The full value is not knowable
      // statically, but the stable prefix is, so anchor on that.
      const dynamic = resolveDynamicAttribute(attrSlice);
      if (!dynamic) continue;
      selector = dynamic.selector;
      strategy = "css";
      stability = dynamic.stability;
    }

    if (seen.has(selector)) continue;
    seen.add(selector);

    const isInput = element === "input" || element === "select" || element === "textarea";
    const fieldType = isInput ? typeAttr || "text" : undefined;
    const label =
      ariaLabel ||
      placeholder ||
      testId ||
      id ||
      name ||
      attrSlice.match(/data-testid=\{[^}]*?["'`]([a-z0-9_-]+)-/i)?.[1] ||
      element;
    const heuristic = isInput
      ? getHeuristicFill(fieldType || "text", `${id ?? ""} ${name ?? ""} ${testId ?? ""} ${placeholder ?? ""}`)
      : undefined;

    results.push({
      selector,
      strategy,
      element,
      label,
      route,
      stability,
      fieldType,
      heuristicValue: heuristic?.value,
      line: tag.line,
    });
  }

  return results;
}

/** SHA-256 of the file content, the cache key the index is built on. */
export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

const MAX_CACHED_INDEXES = 200;
const selectorIndexCache = new Map<string, unknown>();

/**
 * Returns the cached index for this content and route, or builds and stores it.
 * The value is reused as-is: callers that hand it out must not mutate it.
 */
export function cachedSelectorIndex<T>(content: string, route: string, build: () => T): T {
  const key = `${contentHash(content)}:${route}`;
  if (selectorIndexCache.has(key)) {
    return selectorIndexCache.get(key) as T;
  }
  const built = build();
  if (selectorIndexCache.size >= MAX_CACHED_INDEXES) {
    selectorIndexCache.clear();
  }
  selectorIndexCache.set(key, built);
  return built;
}

/** Test hook: forget every cached index. */
export function clearSelectorIndexCache(): void {
  selectorIndexCache.clear();
}
