import { mkdir } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type Page } from "playwright-core";
import type {
  AxeViolation,
  ConsoleEvent,
  FlowDiagnostics,
  FlowStep,
  MobileCheckItem,
  MobileAuditResult,
  NetworkEvent,
  ProjectFileRecord,
  QaFlowRecord,
  VisualIssue,
} from "@/db/schema";
import { resolveBrowser } from "@/lib/browser";
import { estimateTokens } from "@/lib/mapper-engine";
import { screenFileName, screensDirectory } from "@/lib/screens";

export { screenFileName, screensDirectory } from "@/lib/screens";

const VIEWPORTS = [
  { name: "desktop" as const, width: 1280, height: 720, isMobile: false, hasTouch: false },
  { name: "mobile" as const, width: 375, height: 812, isMobile: true, hasTouch: true },
];

const NAVIGATION_TIMEOUT_MS = 25_000;
const ACTION_TIMEOUT_MS = 6_000;
const SETTLE_MS = 350;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
/** WCAG 2.5.8 (AA) minimum target size; 44px is the AAA 2.5.5 figure. */
const MIN_TAP_TARGET_PX = 24;

export interface PlaywrightRunInput {
  flow: QaFlowRecord;
  projectId: number;
  baseUrl: string;
  files: ProjectFileRecord[];
}

export interface PlaywrightRunResult {
  status: "OK" | "ADVERTENCIA" | "FALLIDO";
  durationMs: number;
  steps: FlowStep[];
  diagnostics: FlowDiagnostics;
  estimatedRepairTokens: number;
  screenshots: {
    before: string | null;
    after: string | null;
    beforeDesktop: string | null;
    afterDesktop: string | null;
  };
}

class StepFailure extends Error {
  constructor(
    message: string,
    readonly stepIndex: number
  ) {
    super(message);
  }
}

/** A step selector like `[data-testid^="cart-qty-"]` matches many rows. */
function locatorFor(page: Page, selector: string) {
  return page.locator(selector).first();
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(SETTLE_MS);
}

interface ViewportRun {
  viewport: "desktop" | "mobile";
  steps: FlowStep[];
  consoleErrors: ConsoleEvent[];
  networkEvents: NetworkEvent[];
  axe: AxeViolation[];
  overflowPx: number;
  offender: { selector: string; widthPx: number; tag: string } | null;
  tapTargetViolations: number;
  minInputFontPx: number;
  clsScore: number;
  metaViewportOk: boolean;
  failure: { stepIndex: number; message: string } | null;
  beforePath: string | null;
  afterPath: string | null;
  durationMs: number;
}

async function runViewport(
  browser: Browser,
  input: PlaywrightRunInput,
  viewport: (typeof VIEWPORTS)[number]
): Promise<ViewportRun> {
  const startedAt = Date.now();
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.isMobile,
    hasTouch: viewport.hasTouch,
    deviceScaleFactor: viewport.isMobile ? 2 : 1,
    reducedMotion: "reduce",
  });

  const page = await context.newPage();
  const consoleErrors: ConsoleEvent[] = [];
  const networkEvents: NetworkEvent[] = [];
  const pending = new Map<string, number>();

  await page.addInitScript(() => {
    (window as unknown as { __qaCls: number }).__qaCls = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { value?: number; hadRecentInput?: boolean }>) {
          if (!entry.hadRecentInput && typeof entry.value === "number") {
            (window as unknown as { __qaCls: number }).__qaCls += entry.value;
          }
        }
      }).observe({ type: "layout-shift", buffered: true } as PerformanceObserverInit);
    } catch {
      // layout-shift is Chromium-only; absence just means CLS stays 0.
    }
  });

  page.on("console", (message) => {
    const type = message.type();
    if (type !== "error" && type !== "warning") return;
    if (type === "warning") return;
    consoleErrors.push({
      level: "error",
      message: message.text().slice(0, 500),
      source: message.location().url || input.flow.route,
      line: message.location().lineNumber ?? 0,
    });
  });

  page.on("pageerror", (error) => {
    consoleErrors.push({
      level: "error",
      message: `${error.name}: ${error.message}`.slice(0, 500),
      source: input.flow.route,
      line: 0,
    });
  });

  page.on("request", (request) => {
    pending.set(request.url(), Date.now());
  });

  page.on("response", async (response) => {
    const request = response.request();
    if (request.resourceType() !== "document" && request.resourceType() !== "fetch" && request.resourceType() !== "xhr") {
      return;
    }
    if (networkEvents.length >= 25) return;
    const started = pending.get(request.url()) ?? Date.now();
    networkEvents.push({
      method: request.method(),
      url: new URL(response.url()).pathname,
      status: response.status(),
      durationMs: Math.max(1, Date.now() - started),
    });
  });

  page.on("requestfailed", (request) => {
    if (networkEvents.length >= 25) return;
    networkEvents.push({
      method: request.method(),
      url: new URL(request.url()).pathname,
      status: 0,
      durationMs: 0,
      error: request.failure()?.errorText ?? "request failed",
    });
  });

  const screens = screensDirectory(input.projectId);
  await mkdir(screens, { recursive: true });

  const base = input.baseUrl.replace(/\/$/, "");
  const steps: FlowStep[] = [];
  let failure: { stepIndex: number; message: string } | null = null;
  let beforePath: string | null = null;
  let afterPath: string | null = null;

  for (const [index, step] of input.flow.steps.entries()) {
    const stepStartedAt = Date.now();

    if (failure) {
      steps.push({
        ...step,
        status: "FALLIDO",
        errorMsg: "Bloqueado por paso anterior",
        durationMs: 0,
      });
      continue;
    }

    try {
      if (step.action === "goto") {
        const target = step.value?.startsWith("http") ? step.value : `${base}${step.selector || input.flow.route}`;
        // Dev servers hold an HMR websocket open, so "networkidle" never fires
        // and every navigation would burn its timeout. "load" plus a settle
        // window is the honest signal here.
        await page.goto(target, { waitUntil: "load", timeout: NAVIGATION_TIMEOUT_MS });
        await settle(page);
        beforePath = await capture(page, screens, input.flow.code, "antes", viewport.name);
      } else if (step.action === "fill") {
        await locatorFor(page, step.selector).fill(step.value ?? "", { timeout: ACTION_TIMEOUT_MS });
      } else if (step.action === "select") {
        const element = locatorFor(page, step.selector);
        // Pick a real option up front instead of waiting ACTION_TIMEOUT on a
        // heuristic value the list does not contain.
        const options = await element.evaluate((node) =>
          Array.from((node as HTMLSelectElement).options).map((option) => option.value)
        );
        const preferred =
          options.find((value) => value && value === step.value) ??
          options.find((value) => value && value !== "") ??
          options[0];
        if (preferred === undefined) throw new Error("La lista no tiene opciones seleccionables.");
        await element.selectOption(preferred, { timeout: ACTION_TIMEOUT_MS });
      } else if (step.action === "click") {
        await locatorFor(page, step.selector).click({ timeout: ACTION_TIMEOUT_MS });
        await settle(page);
      }

      steps.push({ ...step, status: "OK", errorMsg: undefined, durationMs: Date.now() - stepStartedAt });
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      failure = { stepIndex: index, message };
      steps.push({ ...step, status: "FALLIDO", errorMsg: message, durationMs: Date.now() - stepStartedAt });
    }
  }

  if (!beforePath) {
    beforePath = await capture(page, screens, input.flow.code, "antes", viewport.name);
  }
  afterPath = await capture(page, screens, input.flow.code, "despues", viewport.name);

  const geometry = await measureGeometry(page, viewport.width);

  let axe: AxeViolation[] = [];
  try {
    const analysis = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    axe = analysis.violations.map((violation) => ({
      ruleId: violation.id,
      impact: (violation.impact ?? "moderate") as AxeViolation["impact"],
      wcagTags: violation.tags.filter((tag) => tag.startsWith("wcag") || tag.startsWith("section")),
      selector: (violation.nodes[0]?.target ?? [violation.id]).join(" "),
      viewport: viewport.name,
      description: violation.help,
      failureSummary: (violation.nodes[0]?.failureSummary ?? violation.description).slice(0, 400),
      helpUrl: violation.helpUrl,
    }));
  } catch (error) {
    consoleErrors.push({
      level: "error",
      message: `axe no pudo analizar la página: ${error instanceof Error ? error.message : String(error)}`,
      source: input.flow.route,
      line: 0,
    });
  }

  await context.close();

  return {
    viewport: viewport.name,
    steps,
    consoleErrors,
    networkEvents,
    axe,
    overflowPx: geometry.overflowPx,
    offender: geometry.offender,
    tapTargetViolations: geometry.tapTargetViolations,
    minInputFontPx: geometry.minInputFontPx,
    clsScore: geometry.clsScore,
    metaViewportOk: geometry.metaViewportOk,
    failure,
    beforePath,
    afterPath,
    durationMs: Date.now() - startedAt,
  };
}

async function capture(
  page: Page,
  directory: string,
  flowCode: string,
  phase: "antes" | "despues",
  viewport: "desktop" | "mobile"
): Promise<string | null> {
  const file = path.join(directory, screenFileName(flowCode, phase, viewport));
  try {
    await page.screenshot({ path: file, fullPage: false });
    return file;
  } catch {
    return null;
  }
}

interface GeometryReport {
  overflowPx: number;
  offender: { selector: string; widthPx: number; tag: string } | null;
  tapTargetViolations: number;
  minInputFontPx: number;
  clsScore: number;
  metaViewportOk: boolean;
}

/**
 * Measures against the device width, not `window.innerWidth`. Under mobile
 * emulation Chromium widens the layout viewport to fit content that does not
 * fit (a 520px card on a 375px screen yields innerWidth ≈ 545), so comparing
 * scrollWidth to innerWidth reports zero overflow and hides the very bug a
 * mobile audit exists to catch.
 */
async function measureGeometry(page: Page, deviceWidth: number): Promise<GeometryReport> {
  return page.evaluate(
    (args) => {
      const expectedWidth = args.expectedWidth;
      const minTapTarget = args.minTapTarget;
      const scrollWidth = document.documentElement.scrollWidth;
      const overflowPx = Math.max(0, scrollWidth - expectedWidth);

    let offender: { selector: string; widthPx: number; tag: string } | null = null;
    if (overflowPx > 0) {
      let widest = 0;
      for (const element of Array.from(document.querySelectorAll("body *"))) {
        const rect = element.getBoundingClientRect();
        if (rect.width > widest && rect.right > expectedWidth + 1) {
          widest = rect.width;
          const testId = element.getAttribute("data-testid");
          const className = typeof element.className === "string" ? element.className.trim().split(/\s+/)[0] : "";
          offender = {
            selector: testId ? `[data-testid="${testId}"]` : className ? `.${className}` : element.tagName.toLowerCase(),
            widthPx: Math.round(rect.width),
            tag: element.tagName.toLowerCase(),
          };
        }
      }
    }

    let tapTargetViolations = 0;
    for (const element of Array.from(
      document.querySelectorAll('button, a, input, select, textarea, [role="button"]')
    )) {
      // WCAG 2.5.8 exempts inline links inside a sentence.
      if (element.tagName === "A" && getComputedStyle(element).display === "inline") continue;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.width < minTapTarget || rect.height < minTapTarget) tapTargetViolations += 1;
    }

    let minInputFontPx = 16;
    const fields = Array.from(document.querySelectorAll("input, select, textarea"));
    if (fields.length > 0) {
      minInputFontPx = Math.min(
        ...fields.map((element) => Number.parseFloat(getComputedStyle(element).fontSize) || 16)
      );
    }

    const viewportMeta = document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "";

    return {
      overflowPx,
      offender,
      tapTargetViolations,
      minInputFontPx,
      clsScore: Number((window as unknown as { __qaCls?: number }).__qaCls ?? 0),
      metaViewportOk: /width\s*=\s*device-width/i.test(viewportMeta),
    };
    },
    { expectedWidth: deviceWidth, minTapTarget: MIN_TAP_TARGET_PX }
  );
}

/** Maps an overflowing element back to the stylesheet rule that sizes it. */
function findLayoutRoot(
  files: ProjectFileRecord[],
  offender: { selector: string; tag: string } | null
): { filePath: string; line: number; snippet: string } | null {
  if (!offender) return null;

  const needle =
    offender.selector.startsWith(".")
      ? offender.selector
      : offender.selector.startsWith("[data-testid=")
        ? null
        : offender.tag;

  for (const file of files) {
    if (file.language !== "css" && file.language !== "scss") continue;
    const lines = file.content.split("\n");
    for (const [index, line] of lines.entries()) {
      const sizes = /(?<![-\w])width:\s*(\d{3,4})px/.test(line);
      if (!sizes) continue;
      if (!needle || line.includes(needle) || lines.slice(Math.max(0, index - 6), index).some((l) => l.includes(needle))) {
        return { filePath: file.filePath, line: index + 1, snippet: line.trim() };
      }
    }
  }

  return null;
}

export async function runFlowWithPlaywright(input: PlaywrightRunInput): Promise<PlaywrightRunResult> {
  const resolution = resolveBrowser();
  if (!resolution) {
    throw new Error("No hay navegador disponible: definí QA_BROWSER_PATH o poné chrome-headless-shell en el PATH.");
  }

  const startedAt = Date.now();
  const browser = await chromium.launch({
    executablePath: resolution.executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  let desktop: ViewportRun;
  let mobile: ViewportRun;
  try {
    desktop = await runViewport(browser, input, VIEWPORTS[0]);
    mobile = await runViewport(browser, input, VIEWPORTS[1]);
  } finally {
    await browser.close();
  }

  const durationMs = Date.now() - startedAt;
  const failed = mobile.failure ?? desktop.failure;
  const overflowPx = Math.max(desktop.overflowPx, mobile.overflowPx);
  const axeViolations = [...desktop.axe, ...mobile.axe];
  const seriousAxe = axeViolations.filter((v) => v.impact === "critical" || v.impact === "serious");
  const contrastOnly =
    seriousAxe.length > 0 && seriousAxe.every((v) => v.ruleId === "color-contrast");

  const status: PlaywrightRunResult["status"] = failed
    ? "FALLIDO"
    : overflowPx > 0 || seriousAxe.length > 0 || mobile.tapTargetViolations > 0
      ? "ADVERTENCIA"
      : "OK";

  const failedResponse = mobile.networkEvents.find((e) => e.status >= 400 || e.status === 0);
  const errorType: FlowDiagnostics["errorType"] = failed
    ? failedResponse
      ? "network_validation"
      : mobile.consoleErrors.length > 0
        ? "runtime_js"
        : "logic_calculation"
    : overflowPx > 0
      ? "visual_layout"
      : contrastOnly
        ? "visual_contrast"
        : "none";

  const layoutRoot = findLayoutRoot(input.files, mobile.offender);
  const failingFile = findFailingFileFromStep(failed, input.files, input.flow.steps);

  const visualIssue: VisualIssue | null =
    overflowPx > 0 && mobile.offender
      ? {
          viewport: "375×812 (Mobile Chromium)",
          kind: "overflow",
          selector: mobile.offender.selector,
          metric: "documentElement.scrollWidth",
          expected: "≤ 375px",
          measured: `${375 + overflowPx}px (+${overflowPx}px)`,
          details: `${mobile.offender.tag} mide ${mobile.offender.widthPx}px y excede el viewport móvil.`,
        }
      : null;

  const mobileAudit: MobileAuditResult = {
    viewport: "375×812",
    devicePreset: "Chromium headless · 375×812 · DPR 2x · hasTouch",
    status:
      mobile.overflowPx > 0 ||
      mobile.tapTargetViolations > 0 ||
      mobile.minInputFontPx < 16 ||
      mobile.clsScore > 0.1 ||
      !mobile.metaViewportOk
        ? "ADVERTENCIA"
        : "OK",
    overflowPx: mobile.overflowPx,
    tapTargetViolations: mobile.tapTargetViolations,
    minInputFontPx: mobile.minInputFontPx,
    metaViewportOk: mobile.metaViewportOk,
    clsScore: Number(mobile.clsScore.toFixed(3)),
    checks: buildMobileChecks(mobile),
  };

  const summary = buildSummary({
    flow: input.flow,
    status,
    failed,
    overflowPx,
    offender: mobile.offender,
    layoutRoot,
    seriousAxe,
    axeViolations,
    mobileAudit,
    durationMs,
  });

  const evidence = {
    sceneKey: `live-${input.flow.code.toLowerCase()}`,
    viewport: "mobile" as const,
    dimensions: "375×812",
    // The UI consumes these through /api/snapshots, which serves the real file
    // from disk and falls back to the synthesized PNG when missing.
    beforePath: input.flow.id > 0 ? `/api/snapshots/${input.flow.id}/before.png` : "",
    afterPath: input.flow.id > 0 && mobile.afterPath ? `/api/snapshots/${input.flow.id}/after.png` : null,
    hasBeforeCapture: Boolean(mobile.beforePath),
    hasAfterCapture: Boolean(mobile.afterPath),
    beforeCapturedAt: new Date().toISOString(),
    afterCapturedAt: mobile.afterPath ? new Date().toISOString() : null,
    pixelDiffPercent: null,
    changedPixels: null,
    captionBefore: `Captura real de ${input.flow.route} antes de ejecutar el flujo.`,
    captionAfter: `Captura real de ${input.flow.route} al terminar el flujo.`,
  };

  return {
    status,
    durationMs,
    steps: mergeSteps(desktop.steps, mobile.steps),
    estimatedRepairTokens:
      status === "OK"
        ? 0
        : 420 +
          estimateTokens(summary) +
          input.flow.involvedFiles.reduce((acc, filePath) => {
            const file = input.files.find((candidate) => candidate.filePath === filePath);
            return acc + (file ? file.estimatedTokens : 180);
          }, 0),
    diagnostics: {
      summary,
      errorType,
      rootFile: layoutRoot?.filePath ?? failingFile?.filePath,
      errorLine: layoutRoot?.line ?? failingFile?.line,
      errorSnippet: layoutRoot?.snippet ?? failingFile?.snippet ?? failed?.message,
      desktopStatus: desktop.failure ? "FALLIDO" : desktop.overflowPx > 0 ? "ADVERTENCIA" : "OK",
      consoleErrors: dedupeConsole([...desktop.consoleErrors, ...mobile.consoleErrors]).slice(0, 8),
      networkEvents: [...mobile.networkEvents].slice(0, 12),
      domMutations: [],
      visualIssue,
      axeViolations,
      mobileAudit,
      visualEvidence: evidence,
      heuristicNotes: `Ejecución real con ${resolution.source} · ${resolution.executablePath}`,
    },
    screenshots: {
      before: mobile.beforePath,
      after: mobile.afterPath,
      beforeDesktop: desktop.beforePath,
      afterDesktop: desktop.afterPath,
    },
  };
}

/** Points at the source line that defines the selector a step could not use. */
function findFailingFileFromStep(
  failed: { stepIndex: number; message: string } | null,
  files: ProjectFileRecord[],
  steps?: FlowStep[]
): { filePath: string; line: number; snippet: string } | null {
  if (!failed || !steps) return null;
  const step = steps[failed.stepIndex];
  if (!step) return null;

  const testId = step.selector.match(/data-testid\^?=["']?([^"'\]]+)/)?.[1];
  const needle = testId ?? step.selector;
  if (!needle) return null;

  for (const file of files) {
    const lines = file.content.split("\n");
    const index = lines.findIndex((line) => line.includes(needle));
    if (index >= 0) return { filePath: file.filePath, line: index + 1, snippet: lines[index].trim() };
  }

  return null;
}

function buildMobileChecks(run: ViewportRun): MobileCheckItem[] {
  return [
    {
      id: "overflow",
      label: "Sin overflow horizontal",
      pass: run.overflowPx === 0,
      measured: run.overflowPx === 0 ? "375px (0px)" : `${375 + run.overflowPx}px (+${run.overflowPx}px)`,
      expected: "≤ 375px",
      library: "playwright-geometry",
    },
    {
      id: "target-size",
      label: "Tap targets ≥ 24×24px",
      pass: run.tapTargetViolations === 0,
      measured: run.tapTargetViolations === 0 ? "todos ≥ 24px" : `${run.tapTargetViolations} elementos < 24px`,
      expected: "≥ 24×24px (WCAG 2.5.8)",
      library: "playwright-geometry",
    },
    {
      id: "input-font",
      label: "Tipografía inputs (evita zoom iOS)",
      pass: run.minInputFontPx >= 16,
      measured: `${run.minInputFontPx}px`,
      expected: "≥ 16px",
      library: "playwright-geometry",
    },
    {
      id: "cls",
      label: "Estabilidad visual (CLS mobile)",
      pass: run.clsScore <= 0.1,
      measured: run.clsScore.toFixed(3),
      expected: "≤ 0.10",
      library: "web-vitals",
    },
    {
      id: "viewport-meta",
      label: "Meta viewport presente",
      pass: run.metaViewportOk,
      measured: run.metaViewportOk ? "width=device-width" : "ausente",
      expected: "width=device-width",
      library: "playwright-geometry",
    },
  ];
}

function mergeSteps(desktop: FlowStep[], mobile: FlowStep[]): FlowStep[] {
  const rank = { OK: 0, ADVERTENCIA: 1, FALLIDO: 2 } as const;
  return desktop.map((step, index) => {
    const counterpart = mobile[index];
    if (!counterpart) return step;
    const worst = rank[counterpart.status] > rank[step.status] ? counterpart : step;
    return {
      ...step,
      status: worst.status,
      errorMsg: worst.errorMsg,
      durationMs: Math.max(step.durationMs, counterpart.durationMs),
    };
  });
}

function dedupeConsole(events: ConsoleEvent[]): ConsoleEvent[] {
  const seen = new Set<string>();
  const result: ConsoleEvent[] = [];
  for (const event of events) {
    const key = `${event.message}|${event.source}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(event);
  }
  return result;
}

function buildSummary(params: {
  flow: QaFlowRecord;
  status: PlaywrightRunResult["status"];
  failed: { stepIndex: number; message: string } | null;
  overflowPx: number;
  offender: { selector: string; widthPx: number } | null;
  layoutRoot: { filePath: string; line: number; snippet: string } | null;
  seriousAxe: AxeViolation[];
  axeViolations: AxeViolation[];
  mobileAudit: MobileAuditResult;
  durationMs: number;
}): string {
  const { flow, status, failed, overflowPx, offender, layoutRoot, seriousAxe, axeViolations, mobileAudit, durationMs } =
    params;

  if (status === "OK") {
    return `${flow.code} ${flow.route} ejecutado en Chromium real (Desktop 1280×720 + Mobile 375×812): ${flow.steps.length} pasos OK, 0 violaciones axe-core, sin overflow. ${durationMs}ms.`;
  }

  if (failed) {
    return `Paso ${failed.stepIndex + 1} de ${flow.code} falló en ${flow.route}: ${failed.message}`;
  }

  if (overflowPx > 0) {
    const origin = layoutRoot
      ? ` Origen: ${layoutRoot.filePath}:${layoutRoot.line} → ${layoutRoot.snippet}`
      : "";
    return `Overflow horizontal móvil de ${overflowPx}px en ${flow.route} (${offender?.selector ?? "elemento sin identificar"} mide ${offender?.widthPx ?? "?"}px y el viewport es 375px).${origin}`;
  }

  if (seriousAxe.length > 0) {
    const rules = [...new Set(seriousAxe.map((violation) => violation.ruleId))].join(", ");
    return `${flow.code} ${flow.route}: ${axeViolations.length} violaciones axe-core (${rules}).`;
  }

  const failedChecks = mobileAudit.checks.filter((check) => !check.pass);
  const details = failedChecks.map((check) => `${check.label}: ${check.measured}`).join(" · ");
  return `${flow.code} ${flow.route} sin errores funcionales, con ${failedChecks.length} alerta(s) de auditoría móvil${details ? ` → ${details}` : ""}.`;
}
