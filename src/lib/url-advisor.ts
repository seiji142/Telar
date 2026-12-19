import type { AxeViolation, ProjectRecord, QaFlowRecord } from "../db/schema.ts";
import type { AdvisorScope, GeneratedSuggestion } from "./advisor-agent.ts";
import {
  axeFindingKey,
  isFindingCovered,
  mobileFindingKey,
  shortMessageHash,
  signalFindingKey,
} from "./improvement-dedupe.ts";
import { flowGotoUrl } from "./route-url.ts";

const MAX_URL_SUGGESTIONS = 10;

function impactToPriority(impact: AxeViolation["impact"]): GeneratedSuggestion["impact"] {
  if (impact === "critical" || impact === "serious") return "alto";
  if (impact === "moderate") return "medio";
  return "bajo";
}

function worstImpact(violations: AxeViolation[]): AxeViolation["impact"] {
  const rank: Record<AxeViolation["impact"], number> = {
    minor: 0,
    moderate: 1,
    serious: 2,
    critical: 3,
  };
  return violations.reduce<AxeViolation["impact"]>(
    (worst, violation) => (rank[violation.impact] > rank[worst] ? violation.impact : worst),
    "minor"
  );
}

function axeViewport(violations: AxeViolation[]): GeneratedSuggestion["viewport"] {
  const viewports = new Set(violations.map((violation) => violation.viewport));
  if (viewports.size !== 1) return "both";
  return [...viewports][0];
}

export interface UrlFinding {
  key: string;
  kind: "axe" | "mobile" | "console" | "network";
  url: string;
  route: string;
  ruleId?: string;
  selector?: string;
  checkId?: string;
  sourceSignal: string;
  category: "code" | "ui_ux";
  title: string;
  rationale: string;
  impact: "alto" | "medio" | "bajo";
  effort: "rápido" | "moderado";
  viewport: "desktop" | "mobile" | "both";
}

function flowTargetUrl(flow: QaFlowRecord): string {
  return flowGotoUrl(flow.steps) ?? (flow.route || "/");
}

function summarizeFlow(flow: QaFlowRecord) {
  const diag = flow.diagnostics;
  const mobile = diag.mobileAudit;
  const evidence = diag.visualEvidence;
  return {
    flow: flow.code,
    url: flowGotoUrl(flow.steps),
    route: flow.route,
    status: flow.status,
    axe: (diag.axeViolations ?? []).slice(0, 12).map((violation) => ({
      rule: violation.ruleId,
      impact: violation.impact,
      selector: violation.selector,
      viewport: violation.viewport,
      description: violation.description.slice(0, 180),
      failureSummary: violation.failureSummary.slice(0, 220),
    })),
    mobile: mobile
      ? {
          status: mobile.status,
          overflowPx: mobile.overflowPx,
          tapTargetViolations: mobile.tapTargetViolations,
          tapTargetOffenders: (diag.tapTargetOffenders ?? []).slice(0, 3).map((target) => ({
            selector: target.selector,
            widthPx: target.widthPx,
            heightPx: target.heightPx,
          })),
          minInputFontPx: mobile.minInputFontPx,
          metaViewportOk: mobile.metaViewportOk,
          clsScore: mobile.clsScore,
          brokenImages: mobile.brokenImages ?? 0,
          brokenImageOffenders: (mobile.brokenImageOffenders ?? []).slice(0, 3),
          failedChecks: (mobile.checks ?? [])
            .filter((check) => !check.pass)
            .map((check) => ({ id: check.id, measured: check.measured, expected: check.expected })),
        }
      : null,
    consoleErrors: (diag.consoleErrors ?? []).slice(0, 4).map((event) => ({
      message: event.message.slice(0, 220),
      source: event.source,
      line: event.line,
    })),
    networkFailures: (diag.networkEvents ?? [])
      .filter((event) => event.status >= 400 || Boolean(event.error))
      .slice(0, 5)
      .map((event) => ({
        method: event.method,
        url: event.url,
        status: event.status,
        error: event.error,
      })),
    captures: evidence
      ? {
          hasBeforeCapture: evidence.hasBeforeCapture,
          beforePath: evidence.beforePath,
          viewport: evidence.viewport,
        }
      : null,
  };
}

/**
 * Catalog of measured findings for an external URL project. Every item has a
 * stable key derived from its target URL and anchor; the local advisor and the
 * Groq response mapping both consume this same list.
 */
export function collectUrlFindings(flows: QaFlowRecord[]): UrlFinding[] {
  const out: UrlFinding[] = [];

  for (const flow of flows) {
    const diag = flow.diagnostics;
    const route = flow.route;
    const url = flowTargetUrl(flow);

    const axeGroups = new Map<string, AxeViolation[]>();
    for (const violation of diag.axeViolations ?? []) {
      const groupKey = `${violation.ruleId}\u0000${violation.selector}`;
      const list = axeGroups.get(groupKey) ?? [];
      list.push(violation);
      axeGroups.set(groupKey, list);
    }
    for (const [groupKey, violations] of axeGroups) {
      const separator = groupKey.indexOf("\u0000");
      const ruleId = groupKey.slice(0, separator);
      const selector = groupKey.slice(separator + 1);
      const impact = worstImpact(violations);
      const category = /contrast|target|color/i.test(ruleId) ? "ui_ux" : "code";
      const detail = violations[0]?.failureSummary?.trim();
      const rationale = (
        `@axe-core/playwright midió ${violations.length} nodo(s) con impacto ${impact} para la regla ${ruleId} ` +
        `en ${selector}. ${violations[0]?.description ?? ""}` +
        `${detail ? ` Detalle: ${detail}` : ""} Evidencia: ${url}.`
      )
        .trim()
        .slice(0, 700);
      out.push({
        key: axeFindingKey(url, ruleId, selector),
        kind: "axe",
        url,
        route,
        ruleId,
        selector,
        sourceSignal: `@axe-core/playwright · ${ruleId} · ${selector}`,
        category,
        title: `Corregir ${ruleId} en ${route} (${selector})`.slice(0, 140),
        rationale,
        impact: impactToPriority(impact),
        effort: "rápido",
        viewport: axeViewport(violations),
      });
    }

    const mobile = diag.mobileAudit;
    if (mobile) {
      const addMobile = (finding: {
        checkId: string;
        category: "code" | "ui_ux";
        title: string;
        rationale: string;
        impact: "alto" | "medio" | "bajo";
        effort: "rápido" | "moderado";
      }) => {
        out.push({
          key: mobileFindingKey(url, finding.checkId),
          kind: "mobile",
          url,
          route,
          checkId: finding.checkId,
          sourceSignal: `playwright-geometry · ${finding.checkId}`,
          category: finding.category,
          title: finding.title.slice(0, 140),
          rationale: finding.rationale.slice(0, 700),
          impact: finding.impact,
          effort: finding.effort,
          viewport: "mobile",
        });
      };

      if (mobile.overflowPx > 0) {
        const offender = diag.visualIssue?.kind === "overflow" ? diag.visualIssue.selector : null;
        addMobile({
          checkId: "overflow",
          category: "ui_ux",
          title: `Eliminar overflow horizontal móvil (+${mobile.overflowPx}px) en ${route}`,
          rationale:
            `La geometría a 375×812 midió documentElement.scrollWidth ${375 + mobile.overflowPx}px ` +
            `(+${mobile.overflowPx}px sobre 375px)` +
            `${offender ? `; el elemento que desborda es ${offender}` : ""}. ` +
            "Revisar anchos fijos, nowrap y contenedores sin max-width.",
          impact: "alto",
          effort: "rápido",
        });
      }

      if (mobile.tapTargetViolations > 0) {
        const offenders = (diag.tapTargetOffenders ?? []).slice(0, 3);
        const offenderText =
          offenders.length > 0
            ? ` Selectores medidos: ${offenders
                .map((target) => `${target.selector} (${target.widthPx}×${target.heightPx}px)`)
                .join(", ")}.`
            : "";
        addMobile({
          checkId: "target-size",
          category: "ui_ux",
          title: `Ampliar ${mobile.tapTargetViolations} tap target(s) menor(es) a 24px en ${route}`,
          rationale:
            `La auditoría móvil detectó ${mobile.tapTargetViolations} control(es) por debajo del mínimo de 24×24px ` +
            `(WCAG 2.5.8).${offenderText}`,
          impact: "medio",
          effort: "rápido",
        });
      }

      if (mobile.minInputFontPx < 16) {
        addMobile({
          checkId: "input-font",
          category: "ui_ux",
          title: `Subir la tipografía de inputs a 16px en ${route}`,
          rationale:
            `El campo más chico midió ${mobile.minInputFontPx}px de fuente: por debajo de 16px Safari/iOS ` +
            "hace zoom automático al enfocar y descoloca el formulario.",
          impact: "medio",
          effort: "rápido",
        });
      }

      if (!mobile.metaViewportOk) {
        addMobile({
          checkId: "viewport-meta",
          category: "code",
          title: `Declarar meta viewport width=device-width en ${route}`,
          rationale:
            "La página no declara <meta name=\"viewport\" content=\"width=device-width\">: sin eso los navegadores móviles " +
            "renderizan a ancho de escritorio y escalan todo el layout.",
          impact: "alto",
          effort: "rápido",
        });
      }

      if (mobile.clsScore > 0.1) {
        addMobile({
          checkId: "cls",
          category: "ui_ux",
          title: `Reducir CLS móvil (${mobile.clsScore.toFixed(3)}) en ${route}`,
          rationale:
            `La métrica de estabilidad visual mobile fue ${mobile.clsScore.toFixed(3)} (umbral recomendado ≤ 0.10). ` +
            "Reservar espacio para imágenes/fuentes y evitar inyecciones de contenido sobre el viewport.",
          impact: "medio",
          effort: "moderado",
        });
      }

      const brokenImages = mobile.brokenImages ?? 0;
      if (brokenImages > 0) {
        const offenders = (mobile.brokenImageOffenders ?? []).slice(0, 3);
        addMobile({
          checkId: "broken-images",
          category: "code",
          title: `Corregir ${brokenImages} imagen(es) rota(s) en ${route}`,
          rationale:
            `${brokenImages} imagen(es) terminaron de cargar con ancho natural 0.` +
            `${
              offenders.length > 0
                ? ` Recursos: ${offenders.map((item) => `${item.selector} → ${item.src}`).join(", ")}.`
                : ""
            }`,
          impact: "medio",
          effort: "rápido",
        });
      }
    }

    const consoleErrors = (diag.consoleErrors ?? []).filter((event) => event.level === "error");
    for (const event of consoleErrors) {
      const hash = shortMessageHash(event.message);
      const sourceSignal = `playwright-console · ${event.source}:${event.line} · ${hash}`;
      out.push({
        key: signalFindingKey(url, sourceSignal),
        kind: "console",
        url,
        route,
        sourceSignal,
        category: "code",
        title: `Corregir 1 error(es) de consola en ${route} (${event.source}:${event.line})`.slice(0, 140),
        rationale:
          `La consola del navegador registró un error durante la auditoría: ${event.message} ` +
          `(${event.source}:${event.line}).`.slice(0, 700),
        impact: "alto",
        effort: "rápido",
        viewport: "both",
      });
    }

    const networkFailures = (diag.networkEvents ?? []).filter(
      (event) => event.status >= 400 || Boolean(event.error)
    );
    for (const event of networkFailures) {
      const outcome = event.error ?? event.status;
      const label = `${event.method} ${event.url} → ${outcome}`;
      const sourceSignal = `playwright-network · ${label}`;
      out.push({
        key: signalFindingKey(url, sourceSignal),
        kind: "network",
        url,
        route,
        sourceSignal,
        category: "code",
        title: `Revisar 1 respuesta(s) fallida(s) de red en ${route} (${label})`.slice(0, 140),
        rationale:
          `La auditoría registró una respuesta fallida o pedido rechazado: ${label}.`.slice(0, 700),
        impact: "alto",
        effort: "rápido",
        viewport: "both",
      });
    }
  }

  return out;
}

/** True when at least one in-scope measured finding is not covered yet. */
export function hasUncoveredUrlFindings(
  flows: QaFlowRecord[],
  coveredKeys: ReadonlySet<string>,
  scope: AdvisorScope = "both"
): boolean {
  return collectUrlFindings(flows).some(
    (finding) =>
      (scope === "both" || finding.category === scope) &&
      !isFindingCovered(finding.key, coveredKeys)
  );
}

/** Compact payload of measured findings for an external URL project. */
export function buildUrlAdvisorPrompt(
  project: Pick<ProjectRecord, "name" | "framework">,
  flows: QaFlowRecord[],
  scope: AdvisorScope,
  coveredKeys: ReadonlySet<string> = new Set()
): string {
  const findings = collectUrlFindings(flows);
  return JSON.stringify({
    proyecto: project.name,
    framework: project.framework,
    modo: "url-externa",
    alcance: scope,
    politica:
      "Solo diagnóstico: no hay archivos fuente; recomendaciones accionables sin filePath ni snippets.",
    hallazgosMedidos: flows.map(summarizeFlow),
    catalogoHallazgos: findings.map((finding, index) => ({
      ref: `F${index + 1}`,
      tipo: finding.kind,
      url: finding.url,
      ruta: finding.route,
      regla: finding.ruleId ?? null,
      selector: finding.selector ?? null,
      check: finding.checkId ?? null,
      senal: finding.sourceSignal,
      categoriaSugerida: finding.category,
      cubierto: isFindingCovered(finding.key, coveredKeys),
    })),
  });
}

/**
 * Deterministic recommendations derived from the measured diagnostics. They
 * never carry snippets or file paths, and filter out findings already covered
 * by any existing suggestion (pending, dismissed or applied).
 */
export function buildUrlLocalSuggestions(
  flows: QaFlowRecord[],
  scope: AdvisorScope,
  existingTitles: Set<string>,
  coveredKeys: ReadonlySet<string> = new Set()
): GeneratedSuggestion[] {
  const out: GeneratedSuggestion[] = [];
  const seen = new Set(existingTitles);

  for (const finding of collectUrlFindings(flows)) {
    if (out.length >= MAX_URL_SUGGESTIONS) break;
    if (isFindingCovered(finding.key, coveredKeys)) continue;
    if (seen.has(finding.title)) continue;
    if (scope === "ui_ux" && finding.category !== "ui_ux") continue;
    if (scope === "code" && finding.category !== "code") continue;
    seen.add(finding.title);
    out.push({
      category: finding.category,
      title: finding.title,
      rationale: finding.rationale,
      impact: finding.impact,
      effort: finding.effort,
      viewport: finding.viewport,
      filePath: "",
      route: finding.url,
      sourceSignal: finding.sourceSignal,
      beforeSnippet: "",
      afterSnippet: "",
    });
  }

  return out;
}
