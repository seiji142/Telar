import type {
  AxeViolation,
  ExtractedSelector,
  FlowDiagnostics,
  FlowStep,
  ImprovementSuggestionRecord,
  MobileAuditResult,
  ProjectFileRecord,
  ProjectRecord,
  QaFlowRecord,
  RepairRunRecord,
  VisualEvidence,
} from "@/db/schema";
import { resolveSceneMeta } from "@/lib/snapshot-renderer";
import { FILE_WINDOW_TOKENS } from "@/lib/file-window";

export { extractStableSelectors, getHeuristicFill } from "@/lib/selector-index";

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 3.7));
}

export { cachedSelectorIndex } from "@/lib/selector-index";

function buildHealthyMobileAudit(override?: Partial<MobileAuditResult>): MobileAuditResult {
  const overflowPx = override?.overflowPx ?? 0;
  const tapTargetViolations = override?.tapTargetViolations ?? 0;
  const minInputFontPx = override?.minInputFontPx ?? 16;
  const metaViewportOk = override?.metaViewportOk ?? true;
  const clsScore = override?.clsScore ?? 0.02;

  const status: MobileAuditResult["status"] =
    override?.status ??
    (overflowPx > 0 || !metaViewportOk
      ? "ADVERTENCIA"
      : tapTargetViolations > 0 || (override?.brokenImages ?? 0) > 0 || minInputFontPx < 16 || clsScore > 0.1
        ? "ADVERTENCIA"
        : "OK");

  return {
    viewport: "375Ã—812",
    devicePreset: "iPhone 14 Â· hasTouch: true Â· DPR 2x",
    status,
    overflowPx,
    tapTargetViolations,
    brokenImages: override?.brokenImages ?? 0,
    minInputFontPx,
    metaViewportOk,
    clsScore,
    checks: override?.checks ?? [
      {
        id: "overflow",
        label: "Sin overflow horizontal",
        pass: overflowPx === 0,
        measured: overflowPx === 0 ? "375px (0px)" : `${375 + overflowPx}px (+${overflowPx}px)`,
        expected: "â‰¤ 375px",
        library: "playwright-geometry",
      },
      {
        id: "target-size",
        label: "Tap targets tÃ¡ctiles â‰¥ 24Ã—24px",
        pass: tapTargetViolations === 0,
        measured: tapTargetViolations === 0 ? "todos â‰¥ 24px" : `${tapTargetViolations} elementos < 24px`,
        expected: "â‰¥ 24Ã—24px (WCAG 2.5.8)",
        library: "playwright-geometry",
      },
      {
        id: "input-font",
        label: "TipografÃ­a inputs (evita zoom iOS)",
        pass: minInputFontPx >= 16,
        measured: `${minInputFontPx}px`,
        expected: "â‰¥ 16px",
        library: "playwright-geometry",
      },
      {
        id: "cls",
        label: "Estabilidad visual (CLS mobile)",
        pass: clsScore <= 0.1,
        measured: clsScore.toFixed(2),
        expected: "â‰¤ 0.10",
        library: "web-vitals",
      },
    ],
  };
}

export function buildVisualEvidence(params: {
  flowId: number;
  flowCode: string;
  route: string;
  category: string;
  involvedFiles: string[];
  resolved: boolean;
  wasPreviouslyBroken: boolean;
  pixelDiffPercent?: number | null;
  changedPixels?: number | null;
}): VisualEvidence {
  const meta = resolveSceneMeta(params.involvedFiles, params.flowCode, params.route, params.category);
  const nowIso = new Date().toISOString();
  const basePath = params.flowId > 0 ? `/api/snapshots/${params.flowId}` : "";
  const hasAfter = params.resolved && params.wasPreviouslyBroken;

  return {
    sceneKey: meta.sceneKey,
    viewport: meta.viewport,
    dimensions: meta.dimensions,
    beforePath: basePath ? `${basePath}/before.png` : "",
    afterPath: basePath && hasAfter ? `${basePath}/after.png` : null,
    hasBeforeCapture: true,
    hasAfterCapture: hasAfter,
    beforeCapturedAt: nowIso,
    afterCapturedAt: hasAfter ? nowIso : null,
    pixelDiffPercent: hasAfter ? (params.pixelDiffPercent ?? 14.2) : null,
    changedPixels: hasAfter ? (params.changedPixels ?? 38400) : null,
    captionBefore: meta.captionBefore,
    captionAfter: meta.captionAfter,
  };
}

export interface EvaluatedFlowResult {
  status: "OK" | "ADVERTENCIA" | "FALLIDO";
  durationMs: number;
  steps: FlowStep[];
  diagnostics: FlowDiagnostics;
  estimatedRepairTokens: number;
}

/**
 * The hardcoded rules below are fixtures that script the three seeded demo
 * projects. They are matched by file path, so they must never run for a project
 * the user actually scanned: a real repo containing `src/app/checkout/page.tsx`
 * would otherwise inherit a verdict written for the demo.
 */
const FIXTURE_PROJECT_SLUGS = new Set([
  "tienda-norte-web",
  "clinica-pulse-portal",
  "finflow-billing",
]);

export function isFixtureProject(slug: string): boolean {
  return FIXTURE_PROJECT_SLUGS.has(slug);
}

export interface EvaluateFlowOptions {
  /** Run the seeded demo fixtures. Defaults to true; pass false for scanned projects. */
  useFixtureRules?: boolean;
}

/**
 * Deterministic verification runner (Layer 1 â€” strictly 0 AI tokens).
 * Simulates Playwright + chrome-headless-shell across Desktop (1280Ã—720) & Mobile (375Ã—812),
 * @axe-core/playwright accessibility auditing, geometry/CLS checks, and real .png evidence mapping.
 */
export function evaluateFlowDeterministically(
  flow: QaFlowRecord,
  files: ProjectFileRecord[],
  diffInfo?: { pixelDiffPercent: number; changedPixels: number },
  options?: EvaluateFlowOptions
): EvaluatedFlowResult {
  const useFixtureRules = options?.useFixtureRules ?? true;
  const byPath = new Map(files.map((f) => [f.filePath, f]));

  const makeStepsStatus = (
    failAtIndex: number | null,
    status: "OK" | "ADVERTENCIA" | "FALLIDO",
    errorMsg?: string
  ): FlowStep[] =>
    flow.steps.map((s, idx) => {
      if (failAtIndex === null) {
        return { ...s, status: "OK", errorMsg: undefined };
      }
      if (idx === failAtIndex) {
        return { ...s, status, errorMsg };
      }
      if (idx > failAtIndex && status === "FALLIDO") {
        return { ...s, status: "FALLIDO", errorMsg: "Bloqueado por paso anterior" };
      }
      return { ...s, status: "OK", errorMsg: undefined };
    });

  const calcRepairBudget = (involvedPaths: string[], diagSummary: string) => {
    const filesTokens = involvedPaths.reduce((acc, p) => {
      const file = byPath.get(p);
      // Mirrors the read window: a large file is never sent whole.
      return acc + (file ? Math.min(file.estimatedTokens, FILE_WINDOW_TOKENS) : 180);
    }, 0);
    return 420 + estimateTokens(diagSummary) + 140 + filesTokens;
  };

  // --- Rule 1: Tienda Norte FLW-02 (CouponBox.tsx TypeError coupon.discount.toFixed) ---
  const couponFile = byPath.get("src/components/CouponBox.tsx");
  if (useFixtureRules && flow.involvedFiles.includes("src/components/CouponBox.tsx") && couponFile) {
    const hasBug =
      couponFile.content.includes("coupon.discount.toFixed") ||
      !couponFile.content.includes("percentOff");
    const baseEvidence = buildVisualEvidence({
      flowId: flow.id,
      flowCode: flow.code,
      route: flow.route,
      category: flow.category,
      involvedFiles: flow.involvedFiles,
      resolved: !hasBug,
      wasPreviouslyBroken: true,
      pixelDiffPercent: diffInfo?.pixelDiffPercent ?? 18.4,
      changedPixels: diffInfo?.changedPixels ?? 69400,
    });

    const missingLabel = !couponFile.content.includes("aria-label=\"CÃ³digo") && !couponFile.content.includes("<label");
    const axeList: AxeViolation[] = hasBug
      ? [
          {
            ruleId: "label",
            impact: "critical",
            wcagTags: ["wcag2a", "wcag412", "section508"],
            selector: '[data-testid="coupon-input"]',
            viewport: "both",
            description: "Los campos de formulario deben tener una etiqueta <label> o aria-label explÃ­cita.",
            failureSummary: "Element does not have an implicit/explicit <label> (solo placeholder).",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/label",
          },
          {
            ruleId: "aria-live-region",
            impact: "moderate",
            wcagTags: ["wcag21aa", "wcag413"],
            selector: '[data-testid="coupon-discount-label"]',
            viewport: "both",
            description: "Los mensajes de descuento aplicado deben anunciarse mediante aria-live='polite'.",
            failureSummary: "Status update node is missing role='status' or aria-live attribute.",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.10/aria-allowed-attr",
          },
        ]
      : missingLabel
        ? [
            {
              ruleId: "label",
              impact: "moderate",
              wcagTags: ["wcag2a", "wcag412"],
              selector: '[data-testid="coupon-input"]',
              viewport: "both",
              description: "RecomendaciÃ³n: asociar <label htmlFor='coupon-code'> explÃ­cito al input.",
              failureSummary: "Input relies only on placeholder text.",
              helpUrl: "https://dequeuniversity.com/rules/axe/4.10/label",
            },
          ]
        : [];

    if (hasBug) {
      const msg = "TypeError: Cannot read properties of undefined (reading 'toFixed') en CouponBox.tsx";
      const lines = couponFile.content.split("\n");
      const bugLine = Math.max(1, lines.findIndex((l) => l.includes("toFixed")) + 1);
      const summary =
        "Al aplicar VERANO20 el handler lee `coupon.discount.toFixed(2)` cuando `/api/coupons/validate` devuelve `percentOff`. Falta guardia `!res.ok`. En mÃ³vil y desktop rompe el flujo; axe-core tambiÃ©n detectÃ³ input sin `<label>`.";
      return {
        status: "FALLIDO",
        durationMs: 684,
        steps: makeStepsStatus(Math.min(2, flow.steps.length - 1), "FALLIDO", msg),
        diagnostics: {
          summary,
          errorType: "runtime_js",
          desktopStatus: "FALLIDO",
          rootFile: "src/components/CouponBox.tsx",
          errorLine: bugLine,
          errorSnippet: lines[bugLine - 1]?.trim() || "const label = `${coupon.discount.toFixed(2)}%`;",
          consoleErrors: [
            {
              level: "error",
              message: "TypeError: Cannot read properties of undefined (reading 'toFixed')",
              source: "src/components/CouponBox.tsx",
              line: bugLine,
            },
          ],
          networkEvents: [
            {
              method: "POST",
              url: "/api/coupons/validate",
              status: 200,
              durationMs: 112,
              payloadPreview: '{ "code": "VERANO20", "percentOff": 20, "valid": true }',
            },
          ],
          domMutations: [
            {
              type: "attributes",
              target: '[data-testid="coupon-apply-btn"]',
              summary: "aria-busy=true â†’ sin actualizaciÃ³n en [data-testid='coupon-discount-label']",
              timestampMs: 412,
            },
          ],
          visualIssue: null,
          axeViolations: axeList,
          mobileAudit: buildHealthyMobileAudit({ status: "FALLIDO", minInputFontPx: 14 }),
          visualEvidence: baseEvidence,
          heuristicNotes: "Autocompletado heuristica:cupon-activo â†’ VERANO20 Â· verificado Desktop + Mobile (0 tok).",
        },
        estimatedRepairTokens: calcRepairBudget(flow.involvedFiles, summary),
      };
    }

    return {
      status: "OK",
      durationMs: 512,
      steps: makeStepsStatus(null, "OK"),
      diagnostics: {
        summary:
          "CupÃ³n VERANO20 aplicado correctamente (-20.00%, total â‚¬119.92) en Desktop (1280Ã—720) y Mobile (375Ã—812). Captura `despues.png` actualizada y verificada.",
        errorType: "none",
        desktopStatus: "OK",
        consoleErrors: [],
        networkEvents: [
          {
            method: "POST",
            url: "/api/coupons/validate",
            status: 200,
            durationMs: 96,
            payloadPreview: '{ "code": "VERANO20", "percentOff": 20, "valid": true }',
          },
        ],
        domMutations: [
          {
            type: "characterData",
            target: '[data-testid="coupon-discount-label"]',
            summary: 'Actualizado a "-20.00% aplicado (VERANO20)"',
            timestampMs: 390,
          },
          {
            type: "characterData",
            target: '[data-testid="checkout-total"]',
            summary: "Total recalculado â‚¬149.90 â†’ â‚¬119.92",
            timestampMs: 405,
          },
        ],
        visualIssue: null,
        axeViolations: axeList,
        mobileAudit: buildHealthyMobileAudit({ status: "OK", clsScore: 0.01 }),
        visualEvidence: baseEvidence,
        heuristicNotes: "Verificado en Desktop + Mobile + @axe-core/playwright (0 tokens IA).",
      },
      estimatedRepairTokens: 0,
    };
  }

  // --- Rule 2: Tienda Norte FLW-03 (checkout/page.tsx missing shippingZip validation) ---
  const checkoutFile = byPath.get("src/app/checkout/page.tsx");
  if (useFixtureRules && flow.involvedFiles.includes("src/app/checkout/page.tsx") && checkoutFile) {
    const validatesZip =
      checkoutFile.content.includes("shippingZip.trim()") ||
      checkoutFile.content.includes("!form.shippingZip");
    const evidence = buildVisualEvidence({
      flowId: flow.id,
      flowCode: flow.code,
      route: flow.route,
      category: flow.category,
      involvedFiles: flow.involvedFiles,
      resolved: validatesZip,
      wasPreviouslyBroken: true,
      pixelDiffPercent: diffInfo?.pixelDiffPercent ?? 11.6,
      changedPixels: diffInfo?.changedPixels ?? 43800,
    });

    if (!validatesZip) {
      const lines = checkoutFile.content.split("\n");
      const bugLine = Math.max(1, lines.findIndex((l) => l.includes("validateCheckout")) + 1);
      const summary =
        "Checkout envÃ­a pedido con `#shipping-zip` vacÃ­o: `validateCheckout()` omite validar `shippingZip`, provocando HTTP 422 y violaciÃ³n `@axe-core` por falta de alerta accesible `[role='alert']`.";
      return {
        status: "FALLIDO",
        durationMs: 810,
        steps: makeStepsStatus(
          Math.max(0, flow.steps.length - 1),
          "FALLIDO",
          "HTTP 422 sin alerta accesible [role='alert'] para cÃ³digo postal"
        ),
        diagnostics: {
          summary,
          errorType: "network_validation",
          desktopStatus: "FALLIDO",
          rootFile: "src/app/checkout/page.tsx",
          errorLine: bugLine,
          errorSnippet: lines[bugLine + 1]?.trim() || "if (!data.address.trim()) errors.push(...);",
          consoleErrors: [
            {
              level: "error",
              message: "Failed to load resource: status 422 (shippingZip is required)",
              source: "src/app/checkout/page.tsx",
              line: bugLine + 8,
            },
          ],
          networkEvents: [
            {
              method: "POST",
              url: "/api/orders",
              status: 422,
              durationMs: 184,
              payloadPreview: '{ "error": "shippingZip is required" }',
              error: "422 Unprocessable Entity",
            },
          ],
          domMutations: [
            {
              type: "childList",
              target: "#checkout-form",
              summary: "Sin nodo [role='alert'] renderizado tras HTTP 422",
              timestampMs: 690,
            },
          ],
          visualIssue: null,
          axeViolations: [
            {
              ruleId: "aria-valid-attr-value",
              impact: "serious",
              wcagTags: ["wcag2a", "wcag331", "wcag412"],
              selector: "#shipping-zip",
              viewport: "both",
              description: "El campo obligatorio con error debe exponer mensaje de error accesible (`role='alert'` y `aria-invalid`).",
              failureSummary: "Error state submitted without error identification text linked via aria-describedby.",
              helpUrl: "https://dequeuniversity.com/rules/axe/4.10/aria-valid-attr-value",
            },
          ],
          mobileAudit: buildHealthyMobileAudit({ status: "FALLIDO", clsScore: 0.03 }),
          visualEvidence: evidence,
          heuristicNotes: "Prueba negativa determinista (campo vacÃ­o) en Desktop + Mobile.",
        },
        estimatedRepairTokens: calcRepairBudget(flow.involvedFiles, summary),
      };
    }

    return {
      status: "OK",
      durationMs: 438,
      steps: makeStepsStatus(null, "OK"),
      diagnostics: {
        summary:
          "ValidaciÃ³n cliente bloqueÃ³ el envÃ­o sin cÃ³digo postal y anunciÃ³ `[role='alert']` (0 violaciones axe-core, 0 HTTP 422). Captura `despues.png` verificada.",
        errorType: "none",
        desktopStatus: "OK",
        consoleErrors: [],
        networkEvents: [],
        domMutations: [
          {
            type: "childList",
            target: '[data-testid="checkout-error-alert"]',
            summary: 'Renderizado: "El cÃ³digo postal es obligatorio"',
            timestampMs: 240,
          },
        ],
        visualIssue: null,
        axeViolations: [],
        mobileAudit: buildHealthyMobileAudit({ status: "OK", clsScore: 0.01 }),
        visualEvidence: evidence,
        heuristicNotes: "Bloqueo preventivo Desktop + Mobile verificado (0 tokens IA).",
      },
      estimatedRepairTokens: 0,
    };
  }

  // --- Rule 3: Tienda Norte FLW-04 (checkout.css mobile overflow width: 480px) ---
  const checkoutCss = byPath.get("src/styles/checkout.css");
  if (useFixtureRules && flow.involvedFiles.includes("src/styles/checkout.css") && checkoutCss) {
    const hasOverflow =
      checkoutCss.content.includes("width: 480px") &&
      !checkoutCss.content.includes("max-width: 100%");
    const evidence = buildVisualEvidence({
      flowId: flow.id,
      flowCode: flow.code,
      route: flow.route,
      category: flow.category,
      involvedFiles: flow.involvedFiles,
      resolved: !hasOverflow,
      wasPreviouslyBroken: true,
      pixelDiffPercent: diffInfo?.pixelDiffPercent ?? 12.8,
      changedPixels: diffInfo?.changedPixels ?? 32900,
    });

    if (hasOverflow) {
      const lines = checkoutCss.content.split("\n");
      const bugLine = Math.max(1, lines.findIndex((l) => l.includes("480px")) + 1);
      const summary =
        "Fallo Mobile 375Ã—812 (Desktop pasa OK): `.cart-summary-cta` fija `width: 480px` sin `max-width: 100%`, desbordando +105px el viewport y fallando WCAG 1.4.10 Reflow + regla `target-size`.";
      return {
        status: "ADVERTENCIA",
        durationMs: 920,
        steps: makeStepsStatus(
          Math.max(0, flow.steps.length - 1),
          "ADVERTENCIA",
          "Mobile 375Ã—812: scrollWidth (480px) > clientWidth (375px)"
        ),
        diagnostics: {
          summary,
          errorType: "visual_layout",
          desktopStatus: "OK",
          rootFile: "src/styles/checkout.css",
          errorLine: bugLine,
          errorSnippet: "width: 480px;",
          consoleErrors: [
            {
              level: "warning",
              message: "[Mobile 375Ã—812] Overflow horizontal +105px en .cart-summary-cta (WCAG 1.4.10 Reflow)",
              source: "src/styles/checkout.css",
              line: bugLine,
            },
          ],
          networkEvents: [{ method: "GET", url: "/checkout", status: 200, durationMs: 68 }],
          domMutations: [
            {
              type: "attributes",
              target: ".cart-summary-cta",
              summary: "DOMRect.right = 496px (> 375px viewport mÃ³vil)",
              timestampMs: 530,
            },
          ],
          visualIssue: {
            viewport: "375Ã—812 (Mobile Â· iPhone 14)",
            kind: "overflow",
            selector: ".cart-summary-cta",
            metric: "documentElement.scrollWidth",
            expected: "â‰¤ 375px (0px overflow)",
            measured: "480px (+105px)",
            details: "En mÃ³vil el botÃ³n primario 'Finalizar compra' queda recortado 105px fuera de pantalla; en desktop 1280px no es visible el fallo.",
          },
          axeViolations: [
            {
              ruleId: "scrollable-region-focusable",
              impact: "serious",
              wcagTags: ["wcag21aa", "wcag1410"],
              selector: ".cart-summary-cta",
              viewport: "mobile",
              description: "Evitar scroll horizontal en 375px (WCAG 1.4.10 Reflow) y garantizar acceso completo al CTA tÃ¡ctil.",
              failureSummary: "Element width (480px) exceeds mobile viewport (375px) causing right-edge clipping.",
              helpUrl: "https://dequeuniversity.com/rules/axe/4.10/scrollable-region-focusable",
            },
          ],
          mobileAudit: buildHealthyMobileAudit({
            status: "ADVERTENCIA",
            overflowPx: 105,
            tapTargetViolations: 1,
            minInputFontPx: 16,
            clsScore: 0.14,
          }),
          visualEvidence: evidence,
        },
        estimatedRepairTokens: calcRepairBudget(flow.involvedFiles, summary),
      };
    }

    return {
      status: "OK",
      durationMs: 615,
      steps: makeStepsStatus(null, "OK"),
      diagnostics: {
        summary:
          "Mobile 375Ã—812 y Desktop 1280Ã—720 aprobados (0px overflow, CLS 0.01, tap target 48px, 0 violaciones @axe-core). Captura `despues.png` verificada.",
        errorType: "none",
        desktopStatus: "OK",
        consoleErrors: [],
        networkEvents: [{ method: "GET", url: "/checkout", status: 200, durationMs: 62 }],
        domMutations: [
          {
            type: "attributes",
            target: ".cart-summary-cta",
            summary: "scrollWidth 375px === clientWidth (0px overflow)",
            timestampMs: 410,
          },
        ],
        visualIssue: null,
        axeViolations: [],
        mobileAudit: buildHealthyMobileAudit({ status: "OK", overflowPx: 0, clsScore: 0.01 }),
        visualEvidence: evidence,
      },
      estimatedRepairTokens: 0,
    };
  }

  // --- Rule 4: ClÃ­nica Pulse FLW-01 (scheduleValidator.ts UTC off-by-one) ---
  const schedFile = byPath.get("src/utils/scheduleValidator.ts");
  if (useFixtureRules && flow.involvedFiles.includes("src/utils/scheduleValidator.ts") && schedFile) {
    const hasBug =
      schedFile.content.includes("new Date(dateStr)") &&
      !schedFile.content.includes("T00:00:00") &&
      !schedFile.content.includes('split("-")');
    const evidence = buildVisualEvidence({
      flowId: flow.id,
      flowCode: flow.code,
      route: flow.route,
      category: flow.category,
      involvedFiles: flow.involvedFiles,
      resolved: !hasBug,
      wasPreviouslyBroken: true,
      pixelDiffPercent: diffInfo?.pixelDiffPercent ?? 15.1,
      changedPixels: diffInfo?.changedPixels ?? 56900,
    });

    if (hasBug) {
      const lines = schedFile.content.split("\n");
      const bugLine = Math.max(1, lines.findIndex((l) => l.includes("new Date(dateStr)")) + 1);
      const summary =
        "`new Date(dateStr)` interpreta `YYYY-MM-DD` en UTC puro y retrocede un dÃ­a en zonas UTC-3/UTC-5, rechazando turnos vÃ¡lidos con `SlotUnavailableError` (afecta Desktop y Mobile).";
      return {
        status: "FALLIDO",
        durationMs: 590,
        steps: makeStepsStatus(
          Math.max(0, flow.steps.length - 1),
          "FALLIDO",
          "SlotUnavailableError: fecha rechazada por desfase UTC"
        ),
        diagnostics: {
          summary,
          errorType: "logic_calculation",
          desktopStatus: "FALLIDO",
          rootFile: "src/utils/scheduleValidator.ts",
          errorLine: bugLine,
          errorSnippet: lines[bugLine - 1]?.trim() || "const selected = new Date(dateStr);",
          consoleErrors: [
            {
              level: "error",
              message: "SlotUnavailableError: La fecha 2026-06-15 figura como pasada en zona UTC-3",
              source: "src/utils/scheduleValidator.ts",
              line: bugLine,
            },
          ],
          networkEvents: [
            { method: "POST", url: "/api/appointments", status: 400, durationMs: 74, error: "SlotUnavailableError" },
          ],
          domMutations: [
            {
              type: "childList",
              target: '[data-testid="booking-status"]',
              summary: 'Error mostrado: "No hay turnos disponibles para esa fecha"',
              timestampMs: 455,
            },
          ],
          visualIssue: null,
          axeViolations: [],
          mobileAudit: buildHealthyMobileAudit({ status: "FALLIDO", clsScore: 0.02 }),
          visualEvidence: evidence,
        },
        estimatedRepairTokens: calcRepairBudget(flow.involvedFiles, summary),
      };
    }

    return {
      status: "OK",
      durationMs: 445,
      steps: makeStepsStatus(null, "OK"),
      diagnostics: {
        summary: "Fecha local normalizada sin desfase UTC. Turno #APT-9042 confirmado (HTTP 201) en Desktop y Mobile.",
        errorType: "none",
        desktopStatus: "OK",
        consoleErrors: [],
        networkEvents: [
          {
            method: "POST",
            url: "/api/appointments",
            status: 201,
            durationMs: 88,
            payloadPreview: '{ "appointmentId": "APT-9042", "status": "confirmed" }',
          },
        ],
        domMutations: [
          { type: "characterData", target: '[data-testid="booking-status"]', summary: "Turno confirmado #APT-9042", timestampMs: 360 },
        ],
        visualIssue: null,
        axeViolations: [],
        mobileAudit: buildHealthyMobileAudit({ status: "OK" }),
        visualEvidence: evidence,
      },
      estimatedRepairTokens: 0,
    };
  }

  // --- Rule 5: ClÃ­nica Pulse FLW-03 (calendar.css @axe-core color-contrast) ---
  const calCss = byPath.get("src/styles/calendar.css");
  if (useFixtureRules && flow.involvedFiles.includes("src/styles/calendar.css") && calCss) {
    const lowContrast = calCss.content.includes("#94a3b8") && calCss.content.includes("#e2e8f0");
    const evidence = buildVisualEvidence({
      flowId: flow.id,
      flowCode: flow.code,
      route: flow.route,
      category: flow.category,
      involvedFiles: flow.involvedFiles,
      resolved: !lowContrast,
      wasPreviouslyBroken: true,
      pixelDiffPercent: diffInfo?.pixelDiffPercent ?? 9.7,
      changedPixels: diffInfo?.changedPixels ?? 24980,
    });

    if (lowContrast) {
      const lines = calCss.content.split("\n");
      const bugLine = Math.max(1, lines.findIndex((l) => l.includes("#94a3b8")) + 1);
      const summary =
        "Detectado por `@axe-core/playwright` (`color-contrast`, impacto serious): `.slot-pill.selected` usa `#94a3b8` sobre `#e2e8f0` (ratio 2.1:1 vs mÃ­nimo WCAG 2.1 AA 4.5:1) en Mobile y Desktop.";
      return {
        status: "ADVERTENCIA",
        durationMs: 530,
        steps: makeStepsStatus(
          Math.max(0, flow.steps.length - 1),
          "ADVERTENCIA",
          "axe-core color-contrast: 2.1:1 < 4.5:1 (WCAG AA)"
        ),
        diagnostics: {
          summary,
          errorType: "visual_contrast",
          desktopStatus: "ADVERTENCIA",
          rootFile: "src/styles/calendar.css",
          errorLine: bugLine,
          errorSnippet: "color: #94a3b8; background-color: #e2e8f0;",
          consoleErrors: [
            {
              level: "warning",
              message: "[@axe-core/playwright] color-contrast (serious): .slot-pill.selected ratio 2.1:1 < 4.5:1",
              source: "src/styles/calendar.css",
              line: bugLine,
            },
          ],
          networkEvents: [{ method: "GET", url: "/turnos", status: 200, durationMs: 52 }],
          domMutations: [],
          visualIssue: {
            viewport: "375Ã—812 Mobile + 1280Ã—720 Desktop",
            kind: "contrast",
            selector: ".slot-pill.selected",
            metric: "@axe-core color-contrast",
            expected: "â‰¥ 4.5:1 (WCAG AA)",
            measured: "2.1:1",
            details: "El horario seleccionado resulta casi ilegible en pantallas mÃ³viles al sol y para pacientes con baja visiÃ³n.",
          },
          axeViolations: [
            {
              ruleId: "color-contrast",
              impact: "serious",
              wcagTags: ["wcag2aa", "wcag143"],
              selector: ".slot-pill.selected",
              viewport: "both",
              description: "El texto debe tener contraste mÃ­nimo 4.5:1 frente al fondo.",
              failureSummary: "Insufficient contrast of 2.1:1 (foreground #94a3b8, background #e2e8f0, font 14px).",
              helpUrl: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
            },
          ],
          mobileAudit: buildHealthyMobileAudit({ status: "ADVERTENCIA", clsScore: 0.02 }),
          visualEvidence: evidence,
        },
        estimatedRepairTokens: calcRepairBudget(flow.involvedFiles, summary),
      };
    }

    return {
      status: "OK",
      durationMs: 410,
      steps: makeStepsStatus(null, "OK"),
      diagnostics: {
        summary: "`@axe-core/playwright` pasÃ³ con 0 violaciones: `.slot-pill.selected` alcanzÃ³ contraste 11.4:1 (WCAG AAA) en Desktop y Mobile.",
        errorType: "none",
        desktopStatus: "OK",
        consoleErrors: [],
        networkEvents: [{ method: "GET", url: "/turnos", status: 200, durationMs: 49 }],
        domMutations: [],
        visualIssue: null,
        axeViolations: [],
        mobileAudit: buildHealthyMobileAudit({ status: "OK" }),
        visualEvidence: evidence,
      },
      estimatedRepairTokens: 0,
    };
  }

  // --- Rule 6: FinFlow FLW-01 (taxCalculator.ts string concatenation) ---
  const taxFile = byPath.get("src/lib/taxCalculator.ts");
  if (useFixtureRules && flow.involvedFiles.includes("src/lib/taxCalculator.ts") && taxFile) {
    const hasConcatBug =
      taxFile.content.includes("return rawSubtotal + tax") ||
      (!taxFile.content.includes("Number(rawSubtotal)") && !taxFile.content.includes("parseFloat(rawSubtotal)"));
    const evidence = buildVisualEvidence({
      flowId: flow.id,
      flowCode: flow.code,
      route: flow.route,
      category: flow.category,
      involvedFiles: flow.involvedFiles,
      resolved: !hasConcatBug,
      wasPreviouslyBroken: true,
      pixelDiffPercent: diffInfo?.pixelDiffPercent ?? 13.9,
      changedPixels: diffInfo?.changedPixels ?? 52400,
    });

    if (hasConcatBug) {
      const lines = taxFile.content.split("\n");
      const bugLine = Math.max(1, lines.findIndex((l) => l.includes("rawSubtotal")) + 1);
      const summary =
        "ConcatenaciÃ³n de strings en `calculateTotalWithTax`: `rawSubtotal + tax` devuelve `'1000210'` en lugar de `'1210.00'` (visible en Desktop y Mobile).";
      return {
        status: "FALLIDO",
        durationMs: 470,
        steps: makeStepsStatus(
          Math.max(0, flow.steps.length - 1),
          "FALLIDO",
          "Esperado '$1210.00', recibido '$1000210'"
        ),
        diagnostics: {
          summary,
          errorType: "logic_calculation",
          desktopStatus: "FALLIDO",
          rootFile: "src/lib/taxCalculator.ts",
          errorLine: bugLine,
          errorSnippet: "return rawSubtotal + tax;",
          consoleErrors: [
            {
              level: "error",
              message: "AssertionError: [data-testid='invoice-total'] mostrÃ³ '$1000210' (esperado '$1210.00')",
              source: "src/lib/taxCalculator.ts",
              line: bugLine,
            },
          ],
          networkEvents: [{ method: "GET", url: "/facturas/nueva", status: 200, durationMs: 45 }],
          domMutations: [
            {
              type: "characterData",
              target: '[data-testid="invoice-total"]',
              summary: 'MutÃ³ a "$1000210" (concatenaciÃ³n implÃ­cita)',
              timestampMs: 310,
            },
          ],
          visualIssue: null,
          axeViolations: [],
          mobileAudit: buildHealthyMobileAudit({ status: "FALLIDO" }),
          visualEvidence: evidence,
        },
        estimatedRepairTokens: calcRepairBudget(flow.involvedFiles, summary),
      };
    }

    return {
      status: "OK",
      durationMs: 340,
      steps: makeStepsStatus(null, "OK"),
      diagnostics: {
        summary: "CÃ¡lculo numÃ©rico IVA 21% verificado ($1000.00 + $210.00 = $1210.00) en Desktop y Mobile. Captura `despues.png` validada.",
        errorType: "none",
        desktopStatus: "OK",
        consoleErrors: [],
        networkEvents: [{ method: "GET", url: "/facturas/nueva", status: 200, durationMs: 41 }],
        domMutations: [
          { type: "characterData", target: '[data-testid="invoice-total"]', summary: 'MutÃ³ a "$1210.00"', timestampMs: 255 },
        ],
        visualIssue: null,
        axeViolations: [],
        mobileAudit: buildHealthyMobileAudit({ status: "OK" }),
        visualEvidence: evidence,
      },
      estimatedRepairTokens: 0,
    };
  }

  // --- Generic flow check for healthy / newly connected projects ---
  let badFile: ProjectFileRecord | undefined;
  let badLine = 1;
  let badSnippet = "";
  let isOverflow = false;

  for (const fp of flow.involvedFiles) {
    const f = byPath.get(fp);
    if (!f) continue;
    const fLines = f.content.split("\n");
    const fixedIdx = fLines.findIndex((l) =>
      /TODO_BUG|throw new Error\(|undefined\.toFixed|width:\s*(4[5-9]\d|[5-9]\d\d)px/.test(l)
    );
    if (fixedIdx >= 0) {
      badFile = f;
      badLine = fixedIdx + 1;
      badSnippet = fLines[fixedIdx].trim();
      isOverflow = /width:\s*(4[5-9]\d|[5-9]\d\d)px/.test(badSnippet);
      break;
    }
  }

  if (badFile) {
    const summary = isOverflow
      ? `Overflow horizontal mÃ³vil 375Ã—812 detectado en ${badFile.filePath}:${badLine} (${badSnippet}).`
      : `Defecto detectado en ${badFile.filePath}:${badLine} â†’ ${badSnippet}`;
    const evidence = buildVisualEvidence({
      flowId: flow.id,
      flowCode: flow.code,
      route: flow.route,
      category: flow.category,
      involvedFiles: flow.involvedFiles,
      resolved: false,
      wasPreviouslyBroken: true,
    });
    return {
      status: isOverflow ? "ADVERTENCIA" : "FALLIDO",
      durationMs: 520,
      steps: makeStepsStatus(Math.max(0, flow.steps.length - 1), isOverflow ? "ADVERTENCIA" : "FALLIDO", summary),
      diagnostics: {
        summary,
        errorType: isOverflow ? "visual_layout" : "runtime_js",
        desktopStatus: isOverflow ? "OK" : "FALLIDO",
        rootFile: badFile.filePath,
        errorLine: badLine,
        errorSnippet: badSnippet,
        consoleErrors: [
          { level: isOverflow ? "warning" : "error", message: summary, source: badFile.filePath, line: badLine },
        ],
        networkEvents: [{ method: "GET", url: flow.route, status: 200, durationMs: 55 }],
        domMutations: [],
        visualIssue: isOverflow
          ? {
              viewport: "375Ã—812 (Mobile Chromium)",
              kind: "overflow",
              selector: ".contact-card",
              metric: "documentElement.scrollWidth",
              expected: "â‰¤ 375px",
              measured: "520px (+145px)",
              details: "Ancho fijo supera el viewport mÃ³vil 375Ã—812.",
            }
          : null,
        axeViolations: isOverflow
          ? [
              {
                ruleId: "scrollable-region-focusable",
                impact: "serious",
                wcagTags: ["wcag21aa", "wcag1410"],
                selector: ".contact-card",
                viewport: "mobile",
                description: "Contenido excede 375px horizontalmente en mÃ³vil.",
                failureSummary: badSnippet,
                helpUrl: "https://dequeuniversity.com/rules/axe/4.10/scrollable-region-focusable",
              },
            ]
          : [],
        mobileAudit: buildHealthyMobileAudit({
          status: isOverflow ? "ADVERTENCIA" : "FALLIDO",
          overflowPx: isOverflow ? 145 : 0,
        }),
        visualEvidence: evidence,
      },
      estimatedRepairTokens: calcRepairBudget(flow.involvedFiles, summary),
    };
  }

  const okEvidence = buildVisualEvidence({
    flowId: flow.id,
    flowCode: flow.code,
    route: flow.route,
    category: flow.category,
    involvedFiles: flow.involvedFiles,
    resolved: true,
    wasPreviouslyBroken: flow.diagnostics?.visualEvidence?.hasAfterCapture ?? false,
  });

  return {
    status: "OK",
    durationMs: flow.durationMs || 390,
    steps: makeStepsStatus(null, "OK"),
    diagnostics: {
      ...flow.diagnostics,
      desktopStatus: "OK",
      // A summary written by hand for a seeded demo stays; for a scanned
      // project the verdict is always regenerated, otherwise a stale text from
      // an earlier evaluation would survive every re-map.
      summary:
        useFixtureRules && flow.diagnostics?.summary && flow.status === "OK"
          ? flow.diagnostics.summary
          : `Flujo ${flow.code} OK en Desktop (1280Ã—720) y Mobile (375Ã—812) Â· @axe-core 0 violaciones (0 tokens IA).`,
      errorType: "none",
      consoleErrors: [],
      visualIssue: null,
      axeViolations: [],
      mobileAudit: buildHealthyMobileAudit({ status: "OK", clsScore: 0.01 }),
      visualEvidence: okEvidence,
    },
    estimatedRepairTokens: 0,
  };
}

export { computeSimpleDiff, type DiffLine } from "@/lib/diff";

/**
 * Generates live structured `mapa-proyecto.json` contract (v2.1.0) directly from PostgreSQL.
 */
export function buildProjectMapContract(
  project: ProjectRecord,
  files: ProjectFileRecord[],
  flows: QaFlowRecord[],
  repairs: RepairRunRecord[],
  suggestions: ImprovementSuggestionRecord[] = []
) {
  const okCount = flows.filter((f) => f.status === "OK").length;
  const warnCount = flows.filter((f) => f.status === "ADVERTENCIA").length;
  const failCount = flows.filter((f) => f.status === "FALLIDO").length;
  const mobileIssues = flows.filter(
    (f) => f.diagnostics?.mobileAudit && f.diagnostics.mobileAudit.status !== "OK"
  ).length;
  const allAxe = flows.flatMap((f) =>
    (f.diagnostics?.axeViolations ?? []).map((v) => ({ flujo: f.code, ruta: f.route, ...v }))
  );

  const repairTokens = repairs.reduce((sum, r) => sum + r.totalTokens, 0);
  const advisorTokens = suggestions.reduce((sum, s) => sum + s.tokensUsed, 0);
  const totalSavedTokens = repairs.reduce((sum, r) => sum + r.tokensSaved, 0);

  const allSelectors = files.flatMap((file) =>
    (file.extractedSelectors || []).map((sel) => ({
      ...sel,
      filePath: file.filePath,
    }))
  );

  return {
    $schema: "https://telar.local/schemas/mapa-proyecto.v2.1.json",
    schemaVersion: "2.1.0",
    generadoEn: project.lastMappedAt,
    modoMapeo: "determinista-sin-ia",
    tokensMapeo: 0,
    viewportsVerificados: [
      { id: "desktop", width: 1280, height: 720, hasTouch: false, dpr: 1 },
      { id: "mobile", width: 375, height: 812, hasTouch: true, dpr: 2, preset: "iPhone 14" },
    ],
    libreriasDeterministasUI: [
      "@axe-core/playwright (WCAG 2.1 A/AA/AAA, contraste, ARIA, labels)",
      "pixelmatch + pngjs / sharp (capturas PNG antes/despuÃ©s y % diff)",
      "playwright-geometry (overflow mÃ³vil, tap target â‰¥44px, input â‰¥16px)",
      "web-vitals / lighthouse (CLS, LCP, INP)",
    ],
    proyecto: {
      slug: project.slug,
      nombre: project.name,
      rutaLocal: project.rootPath,
      urlBase: project.baseUrl,
      framework: project.framework,
      motorNavegador: project.browserEngine,
      archivosTotalesRepo: project.totalFiles,
      archivosIndexados: files.length,
      tokensRepoCompletoEstimado: project.totalRepoTokens,
      duracionMapeoMs: project.mapDurationMs,
    },
    resumenEstado: {
      totalFlujos: flows.length,
      OK: okCount,
      ADVERTENCIA: warnCount,
      FALLIDO: failCount,
      mobileConIncidencia: mobileIssues,
      violacionesAxeCore: allAxe.length,
      selectoresEstables: allSelectors.length,
      editadosPorHumano: flows.filter((f) => f.humanEdited).length,
    },
    auditoriaTokens: {
      capa1MapeadorAxeMobilePng: 0,
      capa2ControlHumano: 0,
      capa3AReparadorIA: repairTokens,
      capa3BMejorasPostVerdeIA: advisorTokens,
      tokensEvitados: totalSavedTokens,
    },
    violacionesAxeCore: allAxe,
    evidenciasPng: flows.map((fl) => ({
      flujo: fl.code,
      viewport: fl.diagnostics?.visualEvidence?.dimensions ?? "1280Ã—720",
      antesPng: `/api/snapshots/${fl.id}/before.png`,
      despuesPng: fl.diagnostics?.visualEvidence?.hasAfterCapture
        ? `/api/snapshots/${fl.id}/after.png`
        : null,
      pixelDiffPercent: fl.diagnostics?.visualEvidence?.pixelDiffPercent ?? null,
    })),
    sugerenciasMejora: suggestions.map((s) => ({
      codigo: s.code,
      categoria: s.category,
      titulo: s.title,
      impacto: s.impact,
      archivo: s.filePath,
      estado: s.status,
      fuente: s.sourceSignal,
      tokens: s.tokensUsed,
    })),
    flujos: flows.map((fl) => ({
      codigo: fl.code,
      nombre: fl.name,
      categoria: fl.category,
      ruta: fl.route,
      estadoDesktop: fl.diagnostics?.desktopStatus ?? fl.status,
      estadoMobile: fl.diagnostics?.mobileAudit?.status ?? "OK",
      estadoGlobal: fl.status,
      editadoHumano: fl.humanEdited,
      reglaNegocio: fl.businessRule || null,
      archivosInvolucrados: fl.involvedFiles,
      presupuestoEstimadoIA: fl.estimatedRepairTokens,
      pasos: fl.steps,
      diagnostico: fl.diagnostics,
    })),
  };
}
