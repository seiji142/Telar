import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page, type Response } from "playwright-core";
import type { ProjectFileRecord, SecurityFindingDraft } from "../../db/schema.ts";
import { resolveBrowser } from "../browser.ts";
import { joinRouteUrl } from "../route-url.ts";
import { buildXssPayloads, SECURITY_PAYLOAD_VERSION, XSS_MARKER_PREFIX } from "./payloads.ts";
import {
  SecurityBudget,
  checkLoopbackResolution,
  checkLoopbackWebSocketResolution,
  validateLoopbackUrl,
} from "./scope.ts";

export interface XssRouteInput {
  route: string;
  /** Full goto URL from a mapped flow, used for its explicit query params. */
  url?: string | null;
}

export interface ScanXssInput {
  baseUrl: string;
  routes: XssRouteInput[];
  files: Pick<ProjectFileRecord, "filePath" | "content" | "route">[];
  budget: SecurityBudget;
  captureDir?: string;
  nonce?: string;
}

export interface XssScanResult {
  findings: SecurityFindingDraft[];
  status: "ok" | "partial" | "failed" | "skipped";
  reason?: string;
  requestsUsed: number;
  finalUrl?: string;
}

interface ProbeCandidate {
  targetUrl: string;
  param: string;
  kind: "query" | "form";
  route: string;
}

interface FormInfo {
  action: string;
  fields: string[];
}

const MAX_CANDIDATES = 40;

function newNonce(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function normalizePath(raw: string): string {
  try {
    return new URL(raw, "http://127.0.0.1").pathname || "/";
  } catch {
    return raw || "/";
  }
}

/** Best-effort source location: first matching line that handles the param on that route. */
export function resolveXssSource(
  files: Pick<ProjectFileRecord, "filePath" | "content" | "route">[],
  route: string,
  param: string
): { filePath: string; line: number } | null {
  const pathname = normalizePath(route);
  const escaped = param.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const paramPattern = new RegExp(
    `(searchParams|query|params|get\\(|name=|URLSearchParams).{0,60}\\b${escaped}\\b|\\b${escaped}\\b.{0,40}(searchParams|get\\(|query)`,
    "i"
  );
  const ordered = [...files].sort((a, b) => {
    const aMatch = a.route === pathname ? 0 : 1;
    const bMatch = b.route === pathname ? 0 : 1;
    return aMatch - bMatch || a.filePath.localeCompare(b.filePath);
  });
  // Prefer the line that actually interpolates the parameter into markup.
  for (const file of ordered) {
    if (file.route !== pathname && !file.content.includes(pathname)) continue;
    const lines = file.content.replace(/\r\n/g, "\n").split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].includes(`\${${param}}`)) {
        return { filePath: file.filePath, line: index + 1 };
      }
    }
  }
  for (const file of ordered) {
    if (file.route !== pathname && !file.content.includes(pathname)) continue;
    const lines = file.content.replace(/\r\n/g, "\n").split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].includes(param) && paramPattern.test(lines[index])) {
        return { filePath: file.filePath, line: index + 1 };
      }
    }
  }
  for (const file of ordered) {
    if (file.route !== pathname) continue;
    const lines = file.content.replace(/\r\n/g, "\n").split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].includes(param)) return { filePath: file.filePath, line: index + 1 };
    }
  }
  return null;
}

async function registerLoopbackGuard(
  context: BrowserContext,
  budget: SecurityBudget
): Promise<void> {
  await context.route("**/*", async (route) => {
    const request = route.request();
    const requestUrl = request.url();
    const allowed = await checkLoopbackResolution(requestUrl).catch(() => ({
      ok: false as const,
      reason: "No se pudo validar el host.",
    }));
    if (!allowed.ok) {
      budget.recordBlocked(requestUrl);
      await route.abort("blockedbyclient").catch(() => undefined);
      return;
    }
    await route.continue().catch(() => undefined);
  });
  await context.routeWebSocket(/.*/, async (ws) => {
    const raw = ws.url();
    const allowed = await checkLoopbackWebSocketResolution(raw).catch(() => ({
      ok: false as const,
      reason: "No se pudo validar el host.",
    }));
    if (!allowed.ok) {
      budget.recordBlocked(raw);
      await ws.close({ code: 1008, reason: "blocked by loopback guard" }).catch(() => undefined);
      return;
    }
    ws.connectToServer();
  });
}

async function readForms(page: Page): Promise<FormInfo[]> {
  // Self-contained page function: module helpers are not serialized.
  return page.evaluate(() => {
    const result: Array<{ action: string; fields: string[] }> = [];
    const forms = Array.from(document.querySelectorAll("form"));
    for (const form of forms) {
      const method = (form.getAttribute("method") || "get").toLowerCase();
      if (method !== "get") continue;
      const fields: string[] = [];
      const elements = Array.from(
        form.querySelectorAll("input, select, textarea")
      ) as Array<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>;
      for (const element of elements) {
        const name = element.getAttribute("name");
        if (!name) continue;
        const type = (element.getAttribute("type") || (element.tagName === "INPUT" ? "text" : "text")).toLowerCase();
        if (["submit", "button", "image", "reset", "file", "password", "hidden"].includes(type)) continue;
        if (!fields.includes(name)) fields.push(name);
      }
      const action = form.getAttribute("action") || window.location.href;
      result.push({ action: new URL(action, window.location.href).href, fields });
    }
    return result;
  });
}

function resultStatusForStop(reason: "requests" | "time" | "5xx"): string {
  if (reason === "5xx") return "El objetivo devolvió demasiados 5xx: se detuvo el probe activo.";
  if (reason === "time") return "Se agotó el tiempo máximo del escaneo.";
  return "Se agotó el máximo de requests del escaneo.";
}

async function screenshotIfRequested(
  page: Page,
  captureDir: string | undefined,
  findingKey: string
): Promise<string | undefined> {
  if (!captureDir) return undefined;
  try {
    await mkdir(captureDir, { recursive: true });
    const hash = createHash("sha1").update(findingKey).digest("hex").slice(0, 10);
    const target = path.join(captureDir, `xss-${hash}.png`);
    await page.screenshot({ path: target, fullPage: false });
    return target;
  } catch {
    return undefined;
  }
}

async function readResponseText(response: Response | null): Promise<string> {
  if (!response) return "";
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/**
 * Reflected XSS probe on GET params and GET forms of mapped routes. Benign
 * markers only; never submits POST; never leaves loopback.
 */
export async function scanXss(input: ScanXssInput): Promise<XssScanResult> {
  const budget = input.budget;
  const startedRequests = budget.requestsUsed;
  const base = validateLoopbackUrl(input.baseUrl);
  if (!base.ok) {
    return { findings: [], status: "failed", reason: base.error, requestsUsed: 0 };
  }
  const resolution = resolveBrowser();
  if (!resolution) {
    return {
      findings: [],
      status: "skipped",
      reason: "No hay binario de Chromium disponible (QA_BROWSER_PATH o PATH).",
      requestsUsed: 0,
    };
  }

  const nonce = input.nonce ?? newNonce();
  const payloads = buildXssPayloads(nonce);
  const markerTag = `${XSS_MARKER_PREFIX}${nonce.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}`;
  const findings: SecurityFindingDraft[] = [];
  const seenKeys = new Set<string>();
  let browser: Browser | null = null;
  let stopReason: "requests" | "time" | "5xx" | null = null;

  try {
    browser = await chromium.launch({
      executablePath: resolution.executablePath,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await registerLoopbackGuard(context, budget);
    const page = await context.newPage();
    page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));

    const candidates: ProbeCandidate[] = [];
    const seenCandidates = new Set<string>();
    const addCandidate = async (candidate: ProbeCandidate) => {
      const target = validateLoopbackUrl(candidate.targetUrl);
      if (!target.ok) {
        budget.recordBlocked(candidate.targetUrl);
        return;
      }
      const resolved = await checkLoopbackResolution(target.url.toString());
      if (!resolved.ok) {
        budget.recordBlocked(target.url.toString());
        return;
      }
      const url = target.url;
      const key = `${url.origin}${url.pathname}:${candidate.param}`;
      if (seenCandidates.has(key) || candidates.length >= MAX_CANDIDATES) return;
      seenCandidates.add(key);
      candidates.push({
        ...candidate,
        targetUrl: url.toString(),
        route: normalizePath(url.pathname),
      });
    };

    for (const routeInput of input.routes) {
      const rawRoute = typeof routeInput.route === "string" ? routeInput.route.trim() : "";
      const gotoUrl = routeInput.url?.trim() || (rawRoute ? joinRouteUrl(base.url.toString(), rawRoute) : "");
      const pageTarget = validateLoopbackUrl(gotoUrl);
      if (!pageTarget.ok) {
        budget.recordBlocked(gotoUrl);
        continue;
      }
      const pageUrl = pageTarget.url;
      const pageResolved = await checkLoopbackResolution(pageUrl.toString());
      if (!pageResolved.ok) {
        budget.recordBlocked(pageUrl.toString());
        continue;
      }
      if (pageUrl.search) {
        for (const param of new Set(pageUrl.searchParams.keys())) {
          await addCandidate({ targetUrl: pageUrl.toString(), param, kind: "query", route: pageUrl.pathname });
        }
      }

      const nav = budget.canRequest();
      if (!nav.ok) {
        stopReason = nav.reason;
        break;
      }
      budget.consume();
      try {
        const response = await page.goto(pageUrl.toString(), {
          waitUntil: "domcontentloaded",
          timeout: budget.limits.requestTimeoutMs,
        });
        if (response) budget.recordStatus(response.status());
        await page.waitForTimeout(120);
        const forms = await readForms(page);
        for (const form of forms) {
          const actionCheck = validateLoopbackUrl(form.action);
          if (!actionCheck.ok) {
            budget.recordBlocked(form.action);
            continue;
          }
          const actionResolved = await checkLoopbackResolution(actionCheck.url.toString());
          if (!actionResolved.ok) {
            budget.recordBlocked(form.action);
            continue;
          }
          for (const field of form.fields) {
            await addCandidate({
              targetUrl: actionCheck.url.toString(),
              param: field,
              kind: "form",
              route: actionCheck.url.pathname,
            });
          }
        }
      } catch {
        // An unreachable route is not a finding by itself; continue with the next.
      }
    }

    const blockedBefore = budget.blockedRequests.length;
    if (stopReason === null) {
      outer: for (const candidate of candidates) {
        for (const payload of payloads) {
          const check = budget.canRequest();
          if (!check.ok) {
            stopReason = check.reason;
            break outer;
          }
          const probeUrl = new URL(candidate.targetUrl);
          probeUrl.searchParams.set(candidate.param, payload);
          const probeCheck = validateLoopbackUrl(probeUrl.toString());
          if (!probeCheck.ok) {
            budget.recordBlocked(probeUrl.toString());
            continue;
          }
          const probeResolved = await checkLoopbackResolution(probeCheck.url.toString());
          if (!probeResolved.ok) {
            budget.recordBlocked(probeCheck.url.toString());
            continue;
          }
          budget.consume();
          let response: Response | null = null;
          try {
            response = await page.goto(probeCheck.url.toString(), {
              waitUntil: "domcontentloaded",
              timeout: budget.limits.requestTimeoutMs,
            });
          } catch {
            continue;
          }
          if (response) {
            budget.recordStatus(response.status());
            const after = budget.canRequest();
            if (!after.ok && after.reason === "5xx") {
              stopReason = "5xx";
              break outer;
            }
          }
          const markerElement = await page
            .evaluate((tag) => {
              const found = Array.from(document.getElementsByTagName(tag));
              if (found.length === 0) return null;
              return found[0].outerHTML.slice(0, 400);
            }, markerTag)
            .catch(() => null);
          const raw = await readResponseText(response);
          if (!markerElement && !raw.includes(payload)) continue;

          const findingKey = `xss:GET:${candidate.route}:${candidate.param}`;
          if (seenKeys.has(findingKey)) break;
          seenKeys.add(findingKey);

          const confidence = markerElement ? "alta" : "media";
          const source = resolveXssSource(input.files, candidate.route, candidate.param);
          const status = response?.status() ?? 0;
          const contentType = response?.headers()["content-type"] ?? "";
          const rawIndex = raw.indexOf(payload);
          const rawFragment =
            rawIndex >= 0
              ? raw.slice(Math.max(0, rawIndex - 90), Math.min(raw.length, rawIndex + payload.length + 90)).slice(0, 320)
              : undefined;
          const capturePath = await screenshotIfRequested(page, input.captureDir, findingKey);
          const payloadNote = `marcador benigno ${payload} (payloads ${SECURITY_PAYLOAD_VERSION})`;
          findings.push({
            code: "SEC-03",
            kind: "xss-reflected",
            severity: "alto",
            confidence,
            title: `XSS reflejado en ${candidate.route} (parámetro "${candidate.param}")`,
            rationale:
              confidence === "alta"
                ? `El parámetro "${candidate.param}" se refleja sin escapar y el navegador lo interpretó como elemento DOM (${markerTag}).`
                : `El parámetro "${candidate.param}" se refleja sin escape en la respuesta HTML aunque el marcador no rompió el DOM en esta prueba.`,
            remediation: `Escapar "${candidate.param}" según el contexto de salida (entidades HTML para texto/atributos, textContent en DOM o escape del framework) y validar el parámetro con una allowlist.`,
            filePath: source?.filePath ?? null,
            line: source?.line ?? null,
            route: candidate.route,
            findingKey,
            evidence: {
              summary: `Reflexión reflejada en GET ${candidate.route}?${candidate.param}=… (${candidate.kind}); confianza ${confidence}.`,
              request: {
                method: "GET",
                url: probeCheck.url.toString(),
                query: { [candidate.param]: payload },
              },
              response: {
                status,
                contentType,
                headers: { "content-type": contentType },
              },
              ...(markerElement ? { dom: markerElement } : {}),
              ...(rawFragment ? { rawFragment } : {}),
              ...(capturePath ? { capturePath } : {}),
              route: candidate.route,
              filePath: source?.filePath,
              line: source?.line,
              payloadVersion: SECURITY_PAYLOAD_VERSION,
              payloadNote,
              confidenceReason: markerElement
                ? "El marcador se materializó como elemento DOM."
                : "El payload aparece sin escape en el HTML crudo.",
            },
          });
          break;
        }
      }
    }

    const requestsUsed = budget.requestsUsed - startedRequests;
    const blockedNow = budget.blockedRequests.slice(blockedBefore);
    if (stopReason) {
      return {
        findings,
        status: "partial",
        reason: resultStatusForStop(stopReason),
        requestsUsed,
      };
    }
    if (blockedNow.length > 0 && requestsUsed === 0) {
      return {
        findings,
        status: "partial",
        reason: "Se bloquearon requests fuera de loopback antes de navegar.",
        requestsUsed,
      };
    }
    return { findings, status: "ok", requestsUsed };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      findings,
      status: "failed",
      reason: `No se pudo ejecutar el probe XSS: ${message.slice(0, 200)}`,
      requestsUsed: budget.requestsUsed - startedRequests,
    };
  } finally {
    if (browser) await browser.close().catch(() => undefined);
  }
}
