/**
 * Security scope and limits. Pure module: no Next/database imports so the
 * guards that decide whether a scan may touch a target can be tested with
 * plain `node --test`.
 */
import { lookup } from "node:dns/promises";
import type { SecurityModule } from "../../db/schema.ts";

export const SECURITY_FOLDER_ONLY_MESSAGE =
  "La pestaña y los endpoints de Seguridad solo aplican a proyectos locales (mode = \"folder\").";

export const LOOPBACK_ONLY_MESSAGE =
  "El escaneo activo solo puede apuntar a loopback (127.0.0.1, localhost o ::1).";

export const AUTHORIZATION_REQUIRED_MESSAGE =
  "Se requiere autorización explícita (authorized: true) para escanear.";

export const SECURITY_DEFAULT_LIMITS = {
  maxRequests: 120,
  maxDurationMs: 15_000,
  requestTimeoutMs: 5_000,
  maxRedirects: 5,
  maxConsecutive5xx: 3,
  fiveXxRateThreshold: 0.5,
  fiveXxMinRequests: 4,
} as const;

export interface SecurityLimits {
  maxRequests: number;
  maxDurationMs: number;
  requestTimeoutMs: number;
  maxRedirects: number;
  maxConsecutive5xx: number;
  fiveXxRateThreshold: number;
  fiveXxMinRequests: number;
}

export type TargetValidation =
  | { ok: true; url: URL }
  | { ok: false; reason: "invalid-url" | "protocol" | "credentials" | "not-loopback"; error: string };

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

/** Normalizes `[::1]` (what `URL.hostname` returns on Node) to `::1`. */
export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
}

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(normalizeHostname(hostname));
}

export function validateLoopbackUrl(raw: string): TargetValidation {
  const value = raw.trim();
  if (!value) return { ok: false, reason: "invalid-url", error: "URL vacía." };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, reason: "invalid-url", error: `URL inválida: ${value.slice(0, 120)}` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: "protocol",
      error: `Protocolo no permitido (${parsed.protocol || "desconocido"}): solo http/https en loopback.`,
    };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "credentials", error: "La URL no puede incluir credenciales." };
  }
  if (!isLoopbackHostname(parsed.hostname)) {
    return {
      ok: false,
      reason: "not-loopback",
      error: `${LOOPBACK_ONLY_MESSAGE} Host recibido: ${parsed.hostname || "(vacío)"}.`,
    };
  }
  return { ok: true, url: parsed };
}

export function isLoopbackUrl(raw: string): boolean {
  return validateLoopbackUrl(raw).ok;
}

export function isLoopbackResolvedAddress(address: string): boolean {
  const value = address.trim().toLowerCase();
  return value === "127.0.0.1" || value === "::1" || value === "0:0:0:0:0:0:0:1" || value === "::ffff:127.0.0.1";
}

export type HostLookup = (hostname: string) => Promise<Array<{ address: string; family?: number }>>;

const defaultHostLookup: HostLookup = async (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

/**
 * Guardrail layer 2: validate the resolved host, not only its literal name.
 * A hosts-file entry for `localhost` must not turn the scanner into an SSRF
 * proxy. Literal loopback addresses skip DNS and accept immediately.
 */
export async function checkLoopbackResolution(
  rawUrl: string,
  resolver: HostLookup = defaultHostLookup
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const validation = validateLoopbackUrl(rawUrl);
  if (!validation.ok) return { ok: false, reason: validation.error };
  const host = normalizeHostname(validation.url.hostname);
  if (host === "127.0.0.1" || host === "::1") return { ok: true };
  let addresses: Array<{ address: string }>;
  try {
    addresses = await resolver(host);
  } catch {
    return { ok: false, reason: `No se pudo resolver el host local ${host}.` };
  }
  if (addresses.length === 0) {
    return { ok: false, reason: `El host local ${host} no resolvió a ninguna dirección.` };
  }
  if (addresses.some((entry) => !isLoopbackResolvedAddress(entry.address))) {
    return {
      ok: false,
      reason: `El host ${host} resolvió fuera de loopback (${addresses.map((entry) => entry.address).join(", ")}); se rechaza el escaneo.`,
    };
  }
  return { ok: true };
}

/** WebSockets use ws:/wss:; validate them like their http/https origin. */
export function websocketUrlToHttp(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "ws:") parsed.protocol = "http:";
    else if (parsed.protocol === "wss:") parsed.protocol = "https:";
    else return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function checkLoopbackWebSocketResolution(
  rawUrl: string,
  resolver: HostLookup = defaultHostLookup
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const converted = websocketUrlToHttp(rawUrl);
  if (!converted) return { ok: false, reason: "WebSocket con protocolo no permitido." };
  return checkLoopbackResolution(converted, resolver);
}

/** Cross-site browser requests to local mutation endpoints are rejected. */
export function isCrossSiteRequest(input: {
  requestUrl: string;
  origin?: string | null;
  secFetchSite?: string | null;
  host?: string | null;
}): boolean {
  const fetchSite = (input.secFetchSite ?? "").trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return true;
  const origin = (input.origin ?? "").trim();
  if (!origin) return false;
  try {
    const parsedOrigin = new URL(origin);
    const requestUrl = new URL(input.requestUrl);
    const host = (input.host ?? "").trim().toLowerCase();
    if (host) {
      if (parsedOrigin.host.toLowerCase() !== host) return true;
      return parsedOrigin.protocol !== requestUrl.protocol;
    }
    return parsedOrigin.origin !== requestUrl.origin;
  } catch {
    return true;
  }
}

/** A request made by the browser context/subresource may only stay in loopback. */
export function isAllowedBrowserRequest(raw: string): boolean {
  return isLoopbackUrl(raw);
}

/** Resolves a redirect `Location` against the current URL and validates it. */
export function resolveLoopbackRedirect(
  currentUrl: string,
  location: string | null | undefined
): TargetValidation {
  if (!location || !location.trim()) {
    return { ok: false, reason: "invalid-url", error: "Redirect sin Location." };
  }
  let resolved: URL;
  try {
    resolved = new URL(location, currentUrl);
  } catch {
    return { ok: false, reason: "invalid-url", error: "Location de redirect inválido." };
  }
  return validateLoopbackUrl(resolved.toString());
}

export interface ScanGuardInput {
  projectMode?: string | null;
  baseUrl: string;
  authorized: boolean;
  modules?: readonly SecurityModule[];
}

export type ScanGuardResult =
  | { ok: true; baseUrl: URL; modules: SecurityModule[] }
  | {
      ok: false;
      status: 400;
      code: "url-mode" | "unauthorized" | "non-loopback" | "invalid-modules";
      error: string;
    };

const DEFAULT_MODULES: readonly SecurityModule[] = ["sast", "passive", "xss"];
const ALLOWED_MODULES: readonly SecurityModule[] = ["sast", "passive", "xss", "deps", "engines"];

export function guardSecurityScan(input: ScanGuardInput): ScanGuardResult {
  if (input.projectMode !== "folder") {
    return { ok: false, status: 400, code: "url-mode", error: SECURITY_FOLDER_ONLY_MESSAGE };
  }
  if (input.authorized !== true) {
    return { ok: false, status: 400, code: "unauthorized", error: AUTHORIZATION_REQUIRED_MESSAGE };
  }
  const target = validateLoopbackUrl(input.baseUrl);
  if (!target.ok) {
    return {
      ok: false,
      status: 400,
      code: "non-loopback",
      error: target.error,
    };
  }
  const modules =
    input.modules === undefined ? [...DEFAULT_MODULES] : [...new Set(input.modules)];
  if (modules.length === 0 || modules.some((module) => !ALLOWED_MODULES.includes(module))) {
    return {
      ok: false,
      status: 400,
      code: "invalid-modules",
      error: "Módulo de seguridad inválido. Permitidos: sast, passive, xss, deps, engines.",
    };
  }
  return { ok: true, baseUrl: target.url, modules };
}

/** Guard shared by every security endpoint: folder-only projects. */
export function guardFolderProject(project: { mode?: string | null } | null | undefined):
  | { ok: true }
  | { ok: false; status: 400 | 404; error: string } {
  if (!project) return { ok: false, status: 404, error: "Proyecto no encontrado." };
  if (project.mode !== "folder") {
    return { ok: false, status: 400, error: SECURITY_FOLDER_ONLY_MESSAGE };
  }
  return { ok: true };
}

export type BudgetStopReason = "requests" | "time" | "5xx";

/**
 * Request/time budget shared by the passive fetch and the XSS probe. It also
 * stops the active module when the target starts answering 5xx consistently:
 * a local app that is failing must not be hammered by more probes.
 */
export class SecurityBudget {
  readonly limits: SecurityLimits;
  private readonly startedAt: number;
  private readonly now: () => number;
  private requests = 0;
  private consecutive5xx = 0;
  private total5xx = 0;
  private stopped5xx = false;
  readonly blockedRequests: string[] = [];

  constructor(limits: Partial<SecurityLimits> = {}, now: () => number = Date.now) {
    this.limits = { ...SECURITY_DEFAULT_LIMITS, ...limits };
    this.now = now;
    this.startedAt = now();
  }

  get requestsUsed(): number {
    return this.requests;
  }

  get remainingRequests(): number {
    return Math.max(0, this.limits.maxRequests - this.requests);
  }

  elapsedMs(): number {
    return Math.max(0, this.now() - this.startedAt);
  }

  recordBlocked(url: string): void {
    if (this.blockedRequests.length < 20) this.blockedRequests.push(url.slice(0, 300));
  }

  canRequest(): { ok: true } | { ok: false; reason: BudgetStopReason } {
    if (this.stopped5xx) return { ok: false, reason: "5xx" };
    if (this.requests >= this.limits.maxRequests) return { ok: false, reason: "requests" };
    if (this.elapsedMs() >= this.limits.maxDurationMs) return { ok: false, reason: "time" };
    return { ok: true };
  }

  consume(): boolean {
    const check = this.canRequest();
    if (!check.ok) return false;
    this.requests += 1;
    return true;
  }

  recordStatus(status: number): void {
    if (status >= 500) {
      this.total5xx += 1;
      this.consecutive5xx += 1;
      if (this.consecutive5xx >= this.limits.maxConsecutive5xx) this.stopped5xx = true;
      if (
        this.requests >= this.limits.fiveXxMinRequests &&
        this.total5xx / this.requests > this.limits.fiveXxRateThreshold
      ) {
        this.stopped5xx = true;
      }
    } else {
      this.consecutive5xx = 0;
    }
  }
}
