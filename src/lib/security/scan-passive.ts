import type { SecurityConfidence, SecurityFindingDraft, SecuritySeverity } from "../../db/schema.ts";
import { PASSIVE_SECURITY_HEADERS } from "./passive-source.ts";
import { SecurityBudget, checkLoopbackResolution, resolveLoopbackRedirect, validateLoopbackUrl } from "./scope.ts";

export interface PassiveScanInput {
  baseUrl: string;
  budget: SecurityBudget;
  fetchImpl?: typeof fetch;
}

export interface PassiveScanResult {
  findings: SecurityFindingDraft[];
  status: "ok" | "partial" | "failed";
  reason?: string;
  requestsUsed: number;
  finalUrl?: string;
}

interface PassiveFindingSpec {
  key: string;
  title: string;
  severity: SecuritySeverity;
  confidence: SecurityConfidence;
  rationale: string;
  remediation: string;
  rule: string;
  summary: string;
  headerName?: string;
  cookieName?: string;
  attribute?: string;
  headers?: Record<string, string>;
  observed?: string[];
}

function passiveFinding(spec: PassiveFindingSpec, status: number, contentType: string): SecurityFindingDraft {
  const headerName = spec.headerName ?? PASSIVE_SECURITY_HEADERS[spec.rule]?.headerName;
  return {
    code: "SEC-04",
    kind: "passive",
    severity: spec.severity,
    confidence: spec.confidence,
    title: spec.title,
    rationale: spec.rationale,
    remediation: spec.remediation,
    filePath: null,
    line: null,
    route: "/",
    findingKey: spec.key,
    evidence: {
      summary: spec.summary,
      route: "/",
      rule: spec.rule,
      ...(headerName ? { headerName } : {}),
      ...(spec.cookieName ? { cookieName: spec.cookieName } : {}),
      ...(spec.attribute ? { attribute: spec.attribute } : {}),
      response: {
        status,
        contentType,
        ...(spec.headers ? { headers: spec.headers } : {}),
      },
      ...(spec.observed ? { observed: spec.observed } : {}),
    },
  };
}

const SECURITY_HEADER_NAMES = [
  "content-security-policy",
  "x-content-type-options",
  "referrer-policy",
  "x-frame-options",
  "permissions-policy",
  "access-control-allow-origin",
  "access-control-allow-credentials",
  "content-type",
] as const;

function collectedSecurityHeaders(headers: Headers): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const name of SECURITY_HEADER_NAMES) {
    const value = headers.get(name);
    if (value !== null) picked[name] = value;
  }
  return picked;
}

export function parseSetCookieHeaders(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === "function") {
    const values = withGetter.getSetCookie();
    if (values.length > 0) return values;
  }
  const single = headers.get("set-cookie");
  if (!single) return [];
  return [single];
}

export interface ParsedCookie {
  name: string;
  value: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string | null;
  rawAttributes: string[];
}

export function parseSetCookie(header: string): ParsedCookie | null {
  const parts = header.split(";").map((part) => part.trim());
  const first = parts.shift() ?? "";
  const eq = first.indexOf("=");
  if (eq <= 0) return null;
  const name = first.slice(0, eq).trim();
  if (!name) return null;
  const value = first.slice(eq + 1).trim();
  let httpOnly = false;
  let secure = false;
  let sameSite: string | null = null;
  for (const attribute of parts) {
    const lower = attribute.toLowerCase();
    if (lower === "httponly") httpOnly = true;
    else if (lower === "secure") secure = true;
    else if (lower.startsWith("samesite=")) {
      sameSite = attribute.slice(attribute.indexOf("=") + 1).trim().toLowerCase() || null;
    }
  }
  return { name, value, httpOnly, secure, sameSite, rawAttributes: parts };
}

/** Only emits a finding when the page is served over HTTPS and embeds HTTP assets. */
export function detectMixedContent(
  html: string,
  finalUrl: string
): { url: string; snippet: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(finalUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const match = /(?:src|href)\s*=\s*["'](http:\/\/[^"']+)["']/i.exec(html);
  if (!match) return null;
  return { url: match[1], snippet: match[0].slice(0, 160) };
}

function cookieSeverity(name: string, attribute: "httponly" | "secure" | "samesite"): SecuritySeverity {
  if (attribute === "secure") return "bajo";
  if (attribute === "httponly") {
    return /sess|auth|token|sid/i.test(name) ? "alto" : "medio";
  }
  return "medio";
}

function pushCookieFindings(
  findings: SecurityFindingDraft[],
  rawCookie: string,
  status: number,
  contentType: string,
  headers: Record<string, string>
): void {
  const cookie = parseSetCookie(rawCookie);
  if (!cookie) return;
  const baseEvidence = { ...headers };
  if (!cookie.httpOnly) {
    findings.push(
      passiveFinding(
        {
          key: `passive:cookie:${cookie.name}:httponly`,
          title: `Cookie "${cookie.name}" sin HttpOnly`,
          severity: cookieSeverity(cookie.name, "httponly"),
          confidence: "alta",
          rationale: "Una cookie sin HttpOnly puede ser leída por JavaScript del navegador y exfiltrarse ante un XSS.",
          remediation: `Agregar HttpOnly a la cookie ${cookie.name} al emitirla desde el servidor.`,
          rule: "cookie:httponly",
          cookieName: cookie.name,
          attribute: "httponly",
          summary: `La cookie "${cookie.name}" se emitió sin el atributo HttpOnly.`,
          headers: baseEvidence,
          observed: cookie.rawAttributes,
        },
        status,
        contentType
      )
    );
  }
  if (!cookie.sameSite) {
    findings.push(
      passiveFinding(
        {
          key: `passive:cookie:${cookie.name}:samesite`,
          title: `Cookie "${cookie.name}" sin SameSite`,
          severity: cookieSeverity(cookie.name, "samesite"),
          confidence: "alta",
          rationale: "Sin SameSite el navegador puede enviar la cookie en peticiones cross-site y habilitar CSRF.",
          remediation: `Agregar SameSite=Lax (o Strict si la cookie es solo de sesión) a ${cookie.name}.`,
          rule: "cookie:samesite",
          cookieName: cookie.name,
          attribute: "samesite",
          summary: `La cookie "${cookie.name}" se emitió sin el atributo SameSite.`,
          headers: baseEvidence,
          observed: cookie.rawAttributes,
        },
        status,
        contentType
      )
    );
  } else if (cookie.sameSite === "none" && !cookie.secure) {
    findings.push(
      passiveFinding(
        {
          key: `passive:cookie:${cookie.name}:samesite-none-insecure`,
          title: `Cookie "${cookie.name}" con SameSite=None sin Secure`,
          severity: "medio",
          confidence: "alta",
          rationale: "SameSite=None exige Secure; sin ese atributo los navegadores rechazan la cookie o la envían de forma insegura.",
          remediation: `Emitir ${cookie.name} con SameSite=None; Secure sobre HTTPS, o usar SameSite=Lax si no cruza sitios.`,
          rule: "cookie:samesite-none",
          cookieName: cookie.name,
          attribute: "samesite-none",
          summary: `La cookie "${cookie.name}" combina SameSite=None con ausencia de Secure.`,
          headers: baseEvidence,
          observed: cookie.rawAttributes,
        },
        status,
        contentType
      )
    );
  }
  if (!cookie.secure) {
    findings.push(
      passiveFinding(
        {
          key: `passive:cookie:${cookie.name}:secure`,
          title: `Cookie "${cookie.name}" sin Secure`,
          severity: cookieSeverity(cookie.name, "secure"),
          confidence: "alta",
          rationale: "Una cookie sin Secure puede viajar por HTTP en claro y ser interceptada.",
          remediation: `Agregar Secure a ${cookie.name} y servir la app solo por HTTPS en producción.`,
          rule: "cookie:secure",
          cookieName: cookie.name,
          attribute: "secure",
          summary: `La cookie "${cookie.name}" se emitió sin el atributo Secure.`,
          headers: baseEvidence,
          observed: cookie.rawAttributes,
        },
        status,
        contentType
      )
    );
  }
}

/**
 * Passive scan of the local base URL: one validated GET (plus loopback
 * redirects within the budget), no active payloads.
 */
export async function scanPassive(input: PassiveScanInput): Promise<PassiveScanResult> {
  const target = validateLoopbackUrl(input.baseUrl);
  if (!target.ok) {
    return { findings: [], status: "failed", reason: target.error, requestsUsed: 0 };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const budget = input.budget;
  let current = target.url.toString();
  let requestsUsed = 0;

  for (let hop = 0; hop <= budget.limits.maxRedirects; hop += 1) {
    const check = budget.canRequest();
    if (!check.ok) {
      return { findings: [], status: "partial", reason: `Límite alcanzado: ${check.reason}.`, requestsUsed };
    }
    budget.consume();
    requestsUsed += 1;
    let response: Response;
    try {
      response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": "Telar-Security-QA/1.0 (loopback; benign)" },
        signal: AbortSignal.timeout(budget.limits.requestTimeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      const message = error instanceof Error ? error.message : String(error);
      return {
        findings: [],
        status: "failed",
        reason: name === "TimeoutError" || /timeout|aborted/i.test(message) ? "timeout" : `fetch-error: ${message}`,
        requestsUsed,
      };
    }
    budget.recordStatus(response.status);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      const redirect = resolveLoopbackRedirect(current, location);
      if (!redirect.ok) {
        budget.recordBlocked(location ?? "(redirect)");
        return {
          findings: [],
          status: "partial",
          reason: `Redirect bloqueado fuera de loopback: ${location ?? "(sin Location)"}`,
          requestsUsed,
          finalUrl: current,
        };
      }
      const resolvedRedirect = await checkLoopbackResolution(redirect.url.toString());
      if (!resolvedRedirect.ok) {
        budget.recordBlocked(redirect.url.toString());
        return {
          findings: [],
          status: "partial",
          reason: `Redirect bloqueado: ${resolvedRedirect.reason}`,
          requestsUsed,
          finalUrl: current,
        };
      }
      current = redirect.url.toString();
      if (hop === budget.limits.maxRedirects) {
        return { findings: [], status: "partial", reason: "Demasiados redirects.", requestsUsed, finalUrl: current };
      }
      continue;
    }

    const status = response.status;
    const headers = response.headers;
    const contentType = headers.get("content-type") ?? "";
    const picked = collectedSecurityHeaders(headers);
    const findings: SecurityFindingDraft[] = [];
    const base = (spec: Omit<PassiveFindingSpec, "headers">) =>
      passiveFinding({ ...spec, headers: picked }, status, contentType);

    if (!headers.get("content-security-policy")) {
      findings.push(
        base({
          key: "passive:header:content-security-policy",
          title: "Falta el header Content-Security-Policy",
          severity: "medio",
          confidence: "alta",
          rationale: "Sin CSP el navegador no restringe qué scripts u orígenes pueden ejecutarse en la página, amplificando cualquier XSS.",
          remediation: "Definir una Content-Security-Policy restrictiva (default-src 'self') en middleware o configuración de headers.",
          rule: "header:content-security-policy",
          summary: "La respuesta local no incluye Content-Security-Policy.",
        })
      );
    }
    const nosniff = headers.get("x-content-type-options");
    if (!nosniff || !/nosniff/i.test(nosniff)) {
      findings.push(
        base({
          key: "passive:header:x-content-type-options",
          title: "Falta X-Content-Type-Options: nosniff",
          severity: "bajo",
          confidence: "alta",
          rationale: "Sin nosniff los navegadores pueden interpretar un recurso con un tipo MIME distinto al declarado.",
          remediation: "Enviar el header X-Content-Type-Options: nosniff en todas las respuestas.",
          rule: "header:x-content-type-options",
          summary: "La respuesta no envía X-Content-Type-Options: nosniff.",
        })
      );
    }
    if (!headers.get("referrer-policy")) {
      findings.push(
        base({
          key: "passive:header:referrer-policy",
          title: "Falta el header Referrer-Policy",
          severity: "bajo",
          confidence: "alta",
          rationale: "Sin Referrer-Policy la URL puede filtrarse a sitios externos o quedar en logs.",
          remediation: "Enviar Referrer-Policy: strict-origin-when-cross-origin o no-referrer.",
          rule: "header:referrer-policy",
          summary: "La respuesta no incluye Referrer-Policy.",
        })
      );
    }
    const csp = headers.get("content-security-policy") ?? "";
    if (!headers.get("x-frame-options") && !/frame-ancestors\s+/i.test(csp)) {
      findings.push(
        base({
          key: "passive:header:x-frame-options",
          title: "Falta protección contra clickjacking (X-Frame-Options / frame-ancestors)",
          severity: "medio",
          confidence: "alta",
          rationale: "Sin X-Frame-Options ni frame-ancestors la página puede embeberse en un iframe ajeno.",
          remediation: "Enviar X-Frame-Options: DENY o SAMEORIGIN, o incluir frame-ancestors 'none' en la CSP.",
          rule: "header:x-frame-options",
          summary: "La respuesta no declara X-Frame-Options ni frame-ancestors.",
        })
      );
    }
    if (!headers.get("permissions-policy")) {
      findings.push(
        base({
          key: "passive:header:permissions-policy",
          title: "Falta el header Permissions-Policy",
          severity: "bajo",
          confidence: "alta",
          rationale: "Sin Permissions-Policy la página no restringe el acceso a cámara, micrófono, ubicación y otras APIs del navegador.",
          remediation: "Enviar Permissions-Policy: camera=(), microphone=(), geolocation=() (o la política que corresponda).",
          rule: "header:permissions-policy",
          summary: "La respuesta no incluye Permissions-Policy.",
        })
      );
    }

    const setCookies = parseSetCookieHeaders(headers);
    for (const rawCookie of setCookies) {
      pushCookieFindings(findings, rawCookie, status, contentType, picked);
    }

    const allowOrigin = headers.get("access-control-allow-origin");
    if (allowOrigin) {
      const allowCredentials = /true/i.test(headers.get("access-control-allow-credentials") ?? "");
      if (allowOrigin.trim() === "*") {
        findings.push(
          base({
            key: allowCredentials
              ? "passive:cors:wildcard-credentials"
              : "passive:cors:wildcard",
            title: allowCredentials
              ? "CORS permite cualquier origen con credenciales"
              : "CORS abierto a cualquier origen",
            severity: allowCredentials ? "alto" : "medio",
            confidence: "alta",
            rationale: allowCredentials
              ? "Access-Control-Allow-Origin: * junto con Allow-Credentials expone respuestas autenticadas a cualquier sitio."
              : "Access-Control-Allow-Origin: * permite que cualquier sitio lea respuestas de la app local.",
            remediation: "Restringir Access-Control-Allow-Origin a una allowlist explícita de orígenes y no reflejar el Origin entrante.",
            rule: "cors:wildcard",
            summary: allowCredentials
              ? "La respuesta declara ACAO * y ACAC true."
              : "La respuesta declara Access-Control-Allow-Origin: *.",
          })
        );
      }
    }

    if (/text\/html/i.test(contentType)) {
      let html = "";
      try {
        html = await response.text();
      } catch {
        html = "";
      }
      const mixed = detectMixedContent(html, current);
      if (mixed) {
        findings.push(
          base({
            key: "passive:mixed-content",
            title: "Contenido mixto: recurso HTTP dentro de una página HTTPS",
            severity: "medio",
            confidence: "alta",
            rationale: "Un recurso http:// en una página https: puede ser bloqueado o interceptado y debilita el canal.",
            remediation: `Servir ${mixed.url} por HTTPS o como ruta relativa del mismo origen.`,
            rule: "mixed-content",
            summary: `La página HTTPS referencia ${mixed.url}.`,
          })
        );
      }
    }

    return { findings, status: "ok", requestsUsed, finalUrl: current };
  }

  return { findings: [], status: "partial", reason: "Demasiados redirects.", requestsUsed };
}
