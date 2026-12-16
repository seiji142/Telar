import { mkdir } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import type {
  AxeViolation,
  ConsoleEvent,
  DiscoveryReport,
  FlowDiagnostics,
  FlowStep,
  MobileCheckItem,
  MobileAuditResult,
  NetworkEvent,
  ProjectFileRecord,
  QaFlowRecord,
  StepMeasurement,
  VisualIssue,
} from "@/db/schema";
import { resolveBrowser } from "@/lib/browser";
import { classifyClick } from "@/lib/discovery/click-policy";
import { skipReasonLabel } from "@/lib/discovery/labels";
import { expandDiscovery, replayProbe, readClickTarget, type ProbeReplay } from "@/lib/discovery/runtime";
import { FILE_WINDOW_TOKENS } from "@/lib/file-window";
import {
  chooseEvidenceViewport,
  evaluateAssertNetwork,
  evaluateAssertText,
  evaluateAssertVisual,
  parseScrollValue,
  worstStepStatus,
} from "@/lib/flow-actions";
import {
  declaredCounters as declaredCountersFrom,
  deriveFlowStatus,
  isDevServerNoise,
  isLikelyBlank,
  isSameOriginRequest,
  isSameRoute,
} from "@/lib/flow-status";
import { findLayoutRoot } from "@/lib/layout-diagnosis";
import { estimateTokens } from "@/lib/mapper-engine";
import { joinRouteUrl } from "@/lib/route-url";
import {
  evidenceTargetsFromAudit,
  evidenceTargetsFromSteps,
  mergeEvidenceTargets,
  type EvidenceTarget,
} from "@/lib/discovery/evidence";
import { findingsDirectory, findingFileName, screenFileName, screensDirectory } from "@/lib/screens";
import { firstStackFrame, resolveSourceFile } from "@/lib/console-targets";
import { pickCssOrigin, type CssRuleOrigin, type MatchedCssRule } from "@/lib/css-origin";
import { mapSourceToProjectPath, originalPositionFor, resolveConsoleErrorsViaSourceMaps } from "@/lib/source-map";
import { diffCapturedPngs } from "@/lib/snapshot-renderer";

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
/**
 * axe is the expensive part of a per-step measurement (~0.3-0.6s each). The cap
 * keeps a long flow bounded, and a capped step says so (`axeSkipped`) instead of
 * reporting zero violations it never looked for.
 */
const MAX_STEP_AXE_RUNS = 8;

export interface PlaywrightRunInput {
  flow: QaFlowRecord;
  projectId: number;
  baseUrl: string;
  files: ProjectFileRecord[];
  /**
   * Findings of a previous run that must be photographed again even if this
   * run no longer reports them. A repair that worked removes the finding, and
   * the "after" frame is exactly what proves the change.
   */
  evidenceTargets?: EvidenceTarget[];
  /**
   * `no-click` keeps discovery passive-in-mutation: hover, scroll and keyboard
   * probes run, but no click probe is planned. Used when re-mapping external
   * URL projects.
   */
  discoveryPolicy?: "all" | "no-click";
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

const MAX_AXE_NODES_PER_VIOLATION = 5;

async function runAxe(page: Page, viewport: "desktop" | "mobile"): Promise<AxeViolation[]> {
  const analysis = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const entries: AxeViolation[] = [];
  for (const violation of analysis.violations) {
    const base = {
      ruleId: violation.id,
      impact: (violation.impact ?? "moderate") as AxeViolation["impact"],
      wcagTags: violation.tags.filter((tag) => tag.startsWith("wcag") || tag.startsWith("section")),
      viewport,
      description: violation.help,
      helpUrl: violation.helpUrl,
    };
    // One entry per failing node, not just the first: a rule like contrast or
    // tap-target rules fails on several elements, and each one is its own fix.
    const nodes = (violation.nodes ?? []).slice(0, MAX_AXE_NODES_PER_VIOLATION);
    if (nodes.length === 0) {
      entries.push({
        ...base,
        selector: violation.id,
        failureSummary: violation.description.slice(0, 400),
      });
      continue;
    }
    for (const node of nodes) {
      entries.push({
        ...base,
        selector: (node.target ?? [violation.id]).join(" "),
        failureSummary: (node.failureSummary ?? violation.description).slice(0, 400),
      });
    }
  }
  return entries;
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
  /** The elements behind the count, so a repair has something to aim at. */
  tapTargetOffenders: Array<{ selector: string; widthPx: number; heightPx: number; tag: string }>;
  /** The matched CSS rule that explains a resting overflow, when CDP resolves it to a project file. */
  cssOrigin: CssRuleOrigin | null;
  /** Images that finished loading with zero natural width: a broken asset. */
  brokenImages: number;
  brokenImageOffenders: Array<{ selector: string; src: string }>;
  minInputFontPx: number;
  clsScore: number;
  metaViewportOk: boolean;
  failure: { stepIndex: number; message: string } | null;
  /**
   * A failed assertion does not block the flow: the page still works, so the
   * remaining interactions deserve their own verdict.
   */
  assertFailure: { stepIndex: number; message: string } | null;
  /** 4xx/5xx and failed requests issued to the app itself. */
  sameOriginFailures: NetworkEvent[];
  /** Uncaught page exceptions, which are defects rather than logged noise. */
  uncaughtErrors: string[];
  /** Console messages from the dev server (HMR socket) that the verdict ignores. */
  ignoredDevNoise: number;
  /**
   * Counters captured right before discovery started. A probe is an experiment,
   * not the user's journey: a 4xx or an exception it triggers is reported on the
   * probe and must not sink the flow, while the same thing during a declared
   * step still does.
   */
  declared: { failures: number; uncaught: number; console: number };
  /** The page rendered, but it is a stub rather than the app. */
  blankPage: boolean;
  beforePath: string | null;
  afterPath: string | null;
  durationMs: number;
  discovery: DiscoveryReport | null;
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
  /** Dev-server messages dropped from the verdict, reported in the notes. */
  let ignoredDevNoise = 0;
  const networkEvents: NetworkEvent[] = [];
  const sameOriginFailures: NetworkEvent[] = [];
  const uncaughtErrors: string[] = [];
  const pending = new Map<string, number>();
  const base = input.baseUrl.replace(/\/$/, "");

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
    const text = message.text();
    // The dev server's own socket is not the app's defect; ignoring it keeps a
    // clean flow from living in ADVERTENCIA forever. It is counted, not hidden.
    if (isDevServerNoise(text)) {
      ignoredDevNoise++;
      return;
    }
    consoleErrors.push({
      level: "error",
      message: text.slice(0, 500),
      source: message.location().url || input.flow.route,
      // Playwright reports 0-based positions; the rest of the app counts lines
      // from 1 (a source map lookup needs the same convention).
      line: (message.location().lineNumber ?? 0) + 1,
      column: (message.location().columnNumber ?? 0) + 1,
    });
  });

  page.on("pageerror", (error) => {
    uncaughtErrors.push(`${error.name}: ${error.message}`.slice(0, 500));
    // The first stack frame is what makes the error repairable: without it the
    // event carries no file, and the panel can only show the text.
    const frame = firstStackFrame(error.stack);
    consoleErrors.push({
      level: "error",
      message: `${error.name}: ${error.message}`.slice(0, 500),
      source: frame?.source ?? input.flow.route,
      line: frame?.line ?? 0,
      column: frame?.column,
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
    const event: NetworkEvent = {
      method: request.method(),
      url: new URL(response.url()).pathname,
      status: response.status(),
      durationMs: Math.max(1, Date.now() - started),
    };
    if (networkEvents.length < 25) networkEvents.push(event);
    // The app answering with an error status is a defect, whether or not a flow
    // step noticed it: an authenticated screen can render perfectly while every
    // API call returns 403.
    if (event.status >= 400 && sameOriginFailures.length < 10 && isSameOriginRequest(base, response.url())) {
      sameOriginFailures.push(event);
    }
  });

  page.on("requestfailed", (request) => {
    const failedEvent: NetworkEvent = {
      method: request.method(),
      url: new URL(request.url()).pathname,
      status: 0,
      durationMs: 0,
      error: request.failure()?.errorText ?? "request failed",
    };
    if (networkEvents.length < 25) networkEvents.push(failedEvent);
    if (sameOriginFailures.length < 10 && isSameOriginRequest(base, request.url())) {
      sameOriginFailures.push(failedEvent);
    }
  });

  const screens = screensDirectory(input.projectId);
  await mkdir(screens, { recursive: true });

  const steps: FlowStep[] = [];
  let failure: { stepIndex: number; message: string } | null = null;
  let assertFailure: { stepIndex: number; message: string } | null = null;
  let beforePath: string | null = null;
  let afterPath: string | null = null;
  let axeRuns = 0;
  let lastMeasurement: StepMeasurement | undefined;
  let restAxeCaptured = false;
  let restAxeSignatures: string[] = [];
  let discoveryHandled = false;
  // What the probes caused: subtracted from the totals after the flow ends.
  let discoveryDelta = { failures: 0, uncaught: 0, console: 0 };
  let declaredCounters = { failures: 0, uncaught: 0, console: 0 };
  let worstReplay: ProbeReplay | null = null;
  let discoveryReport: DiscoveryReport | null = null;

  /**
   * Snapshot of the page right after a step changed it. The final measurement
   * runs once the flow is over, so an overflow that exists only while a tooltip
   * is open would otherwise be invisible.
   */
  const measureAfterStep = async (): Promise<StepMeasurement> => {
    const geometry = await measureGeometry(page, viewport.width);
    let seriousAxe = 0;
    let axeSkipped = false;
    if (axeRuns < MAX_STEP_AXE_RUNS) {
      axeRuns += 1;
      try {
        const violations = await runAxe(page, viewport.name);
        const serious = violations.filter(
          (violation) => violation.impact === "critical" || violation.impact === "serious"
        );
        seriousAxe = serious.length;
        if (!restAxeCaptured) {
          restAxeSignatures = serious.map((violation) => `${violation.ruleId} ${violation.selector}`);
          restAxeCaptured = true;
        }
      } catch {
        axeSkipped = true;
      }
    } else {
      axeSkipped = true;
    }
    return {
      viewport: viewport.name,
      overflowPx: geometry.overflowPx,
      offenderSelector: geometry.offender?.selector ?? null,
      offenderTag: geometry.offender?.tag ?? null,
      seriousAxe,
      tapTargetViolations: geometry.tapTargetViolations,
      ...(axeSkipped ? { axeSkipped: true } : {}),
    };
  };

  for (const [index, step] of input.flow.steps.entries()) {
    const stepStartedAt = Date.now();

    if (step.action === "discover" || step.origin === "discovered") {
      if (!discoveryHandled) {
        if (failure) {
          steps.push({
            ...step,
            status: "FALLIDO",
            errorMsg: "Bloqueado por paso anterior",
            durationMs: 0,
          });
        } else {
          const rest = steps.find((candidate) => candidate.action === "goto")?.measurement;
          const returnUrl = input.flow.steps.find((candidate) => candidate.action === "goto")?.value
            || joinRouteUrl(base, input.flow.route);
          // Counters at the moment the probes start. What the probes cause is
          // subtracted at the end, so the order of declared steps no longer
          // matters (a human-edited flow can put them after this marker).
          const beforeProbes = {
            failures: sameOriginFailures.length,
            uncaught: uncaughtErrors.length,
            console: consoleErrors.length,
          };
          const expanded = await expandDiscovery({
            page,
            files: input.files,
            priorSteps: input.flow.steps,
            isMobile: viewport.isMobile,
            viewport: viewport.name,
            deviceWidth: viewport.width,
            viewportHeight: viewport.height,
            returnUrl,
            restOverflowPx: rest?.overflowPx ?? 0,
            restTapTargets: rest?.tapTargetViolations ?? 0,
            restAxeSignatures,
            allowClicks: input.discoveryPolicy !== "no-click",
            signals: () => ({
              errors: consoleErrors.length + uncaughtErrors.length,
              failures: sameOriginFailures.length,
            }),
            confirmAxe: async () => {
              if (axeRuns >= MAX_STEP_AXE_RUNS) return { serious: 0, signatures: [], skipped: true };
              axeRuns += 1;
              try {
                const violations = await runAxe(page, viewport.name);
                const serious = violations.filter(
                  (violation) => violation.impact === "critical" || violation.impact === "serious"
                );
                return {
                  serious: serious.length,
                  signatures: serious.map((violation) => `${violation.ruleId} ${violation.selector}`),
                  skipped: false,
                };
              } catch {
                return { serious: 0, signatures: [], skipped: true };
              }
            },
          });
          steps.push(...expanded.steps);
          worstReplay = expanded.worstReplay;
          discoveryReport = expanded.report;
          discoveryDelta = {
            failures: sameOriginFailures.length - beforeProbes.failures,
            uncaught: uncaughtErrors.length - beforeProbes.uncaught,
            console: consoleErrors.length - beforeProbes.console,
          };
        }
        discoveryHandled = true;
      }
      continue;
    }

    if (failure) {
      steps.push({
        ...step,
        status: "FALLIDO",
        errorMsg: "Bloqueado por paso anterior",
        durationMs: 0,
      });
      continue;
    }

    // A hover is not part of the experience on a touch device. Reporting it OK
    // would claim a check that never ran, which is the defect this feature kills.
    if (step.action === "hover" && viewport.isMobile) {
      steps.push({
        ...step,
        status: "OMITIDO",
        errorMsg: undefined,
        durationMs: Date.now() - stepStartedAt,
      });
      continue;
    }

    let measurement: StepMeasurement | undefined;

    try {
      if (step.action === "goto") {
        const target = step.value?.startsWith("http")
          ? step.value
          : joinRouteUrl(base, step.selector || input.flow.route);
        // Dev servers hold an HMR websocket open, so "networkidle" never fires
        // and every navigation would burn its timeout. "load" plus a settle
        // window is the honest signal here.
        await page.goto(target, { waitUntil: "load", timeout: NAVIGATION_TIMEOUT_MS });
        await settle(page);
        beforePath = await capture(page, screens, input.flow.code, "inicio", viewport.name);
        measurement = await measureAfterStep();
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
        const located = await locatorFor(page, step.selector)
          .count()
          .catch(() => 0);
        if (located === 0) throw new Error(`No se encontró ${step.selector}`);
        // A selector Playwright accepts (`text=`, `role=`) may not be valid for
        // querySelector. Unclassifiable is not clickable: the gate refuses and
        // says so instead of guessing.
        const target = await page.evaluate(readClickTarget, step.selector).catch(() => null);
        const decision = target
          ? classifyClick({ ...target, pageOrigin: new URL(base).origin })
          : { click: false as const, reason: "unclassified" as const };
        if (!decision.click) {
          steps.push({
            ...step,
            status: "OMITIDO",
            skipReason: "not-safe",
            errorMsg: target
              ? skipReasonLabel("not-safe")
              : "no se pudo clasificar el destino; no se clickea",
            durationMs: Date.now() - stepStartedAt,
          });
          continue;
        }
        const urlBefore = page.url();
        await locatorFor(page, step.selector).click({ timeout: ACTION_TIMEOUT_MS });
        await settle(page);
        if (navigatedAway(urlBefore, page.url())) {
          await page.goto(urlBefore, { waitUntil: "load", timeout: NAVIGATION_TIMEOUT_MS });
          steps.push({
            ...step,
            status: "OMITIDO",
            skipReason: "navigation",
            errorMsg: "navegó fuera de la ruta; se volvió con goto",
            durationMs: Date.now() - stepStartedAt,
          });
          continue;
        }
        // Playwright leaves the pointer on the element it clicked. That residue
        // opens hover-only states which then get attributed to the click.
        await page.mouse.move(1, 1).catch(() => undefined);
        await page.waitForTimeout(120);
        measurement = await measureAfterStep();
      } else if (step.action === "hover") {
        await locatorFor(page, step.selector).hover({ timeout: ACTION_TIMEOUT_MS });
        await settle(page);
        measurement = await measureAfterStep();
      } else if (step.action === "scroll") {
        const plan = parseScrollValue(step.value);
        if (!plan.ok) throw new Error(plan.reason);
        const offset = plan.offset;
        if (step.selector) {
          await locatorFor(page, step.selector).evaluate((node, top) => {
            const element = node as HTMLElement;
            if (top === "bottom") element.scrollTop = element.scrollHeight;
            else if (top === "top") element.scrollTop = 0;
            else element.scrollTop = top;
          }, offset);
        } else {
          await page.evaluate((top) => {
            if (top === "bottom") window.scrollTo(0, document.body.scrollHeight);
            else if (top === "top") window.scrollTo(0, 0);
            else window.scrollTo(0, top);
          }, offset);
        }
        await settle(page);
        measurement = await measureAfterStep();
      } else if (step.action === "press") {
        const key = (step.value ?? "").trim();
        if (!key) throw new Error("press necesita la tecla en `value` (ej. Escape, Enter, Tab).");
        if (step.selector) {
          await locatorFor(page, step.selector).press(key, { timeout: ACTION_TIMEOUT_MS });
        } else {
          await page.keyboard.press(key);
        }
        await settle(page);
        measurement = await measureAfterStep();
      } else if (step.action === "assert_text") {
        const actual = await locatorFor(page, step.selector).innerText({ timeout: ACTION_TIMEOUT_MS });
        const result = evaluateAssertText(actual, step.expected ?? step.value);
        if (!result.pass) throw new Error(result.reason);
      } else if (step.action === "assert_network") {
        const result = evaluateAssertNetwork(
          { events: networkEvents, failures: sameOriginFailures },
          step.expected ?? step.value
        );
        if (!result.pass) throw new Error(result.reason);
      } else if (step.action === "assert_visual") {
        const result = evaluateAssertVisual(lastMeasurement, step.expected ?? step.value);
        if (!result.pass) throw new Error(result.reason);
      }

      if (measurement) lastMeasurement = measurement;
      steps.push({
        ...step,
        status: "OK",
        errorMsg: undefined,
        durationMs: Date.now() - stepStartedAt,
        ...(measurement ? { measurement } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      // A failed assertion is a finding, not a broken flow: the page still
      // works, so the next interaction can be checked in the same run.
      if (step.action.startsWith("assert_")) {
        assertFailure ??= { stepIndex: index, message };
      } else {
        failure = { stepIndex: index, message };
      }
      steps.push({ ...step, status: "FALLIDO", errorMsg: message, durationMs: Date.now() - stepStartedAt });
    }
  }

  // The flow's own events, whatever the order: totals minus what the probes
  // caused. Snapshot taken before the closing axe pass, which is not a step.
  declaredCounters = declaredCountersFrom(
    {
      failures: sameOriginFailures.length,
      uncaught: uncaughtErrors.length,
      console: consoleErrors.length,
    },
    discoveryDelta
  );

  if (!beforePath) {
    beforePath = await capture(page, screens, input.flow.code, "inicio", viewport.name);
  }
  if (worstReplay) await replayProbe(page, worstReplay);
  afterPath = await capture(page, screens, input.flow.code, "fin", viewport.name);

  const geometry = await measureGeometry(page, viewport.width);
  // The matched CSS rule is better evidence than a text search: ask the
  // browser which rules actually apply to the overflowing element. When the
  // overflow belongs to a step, that step's offender names the element better
  // than the resting page does (the widest-container heuristic can blame an
  // ancestor), so it is queried first; the heuristic stays as the fallback.
  const stepped = steps
    .filter((step) => step.measurement && step.measurement.overflowPx > 0 && step.measurement.offenderSelector)
    .sort((a, b) => (b.measurement!.overflowPx ?? 0) - (a.measurement!.overflowPx ?? 0))[0];
  const steppedSelector = stepped?.measurement?.offenderSelector ?? null;
  const candidates: string[] = [];
  if (steppedSelector && (stepped?.measurement?.overflowPx ?? 0) >= geometry.overflowPx) {
    candidates.push(steppedSelector);
  }
  if (geometry.overflowPx > 0 && geometry.offender) candidates.push(geometry.offender.selector);
  if (steppedSelector && !candidates.includes(steppedSelector)) candidates.push(steppedSelector);

  let cssOrigin: CssRuleOrigin | null = null;
  for (const selector of candidates) {
    cssOrigin = await locateCssOrigin(context, page, selector, input.files);
    if (cssOrigin) break;
  }

  let axe: AxeViolation[] = [];
  try {
    axe = await runAxe(page, viewport.name);
  } catch (error) {
    consoleErrors.push({
      level: "error",
      message: `axe no pudo analizar la página: ${error instanceof Error ? error.message : String(error)}`,
      source: input.flow.route,
      line: 0,
    });
  }

  // Visual proof of every finding, cropped to the element it is about. It runs
  // with the page at rest and after the worst probe was replayed, so a tooltip
  // that caused the finding is still open in its own frame. Evidence never
  // sinks the run: a failed shot is silence, not a failed flow.
  try {
    // This run's findings and the previous run's targets are the same probe
    // when a repair did not resolve it: one frame per step, not two.
    const targets = mergeEvidenceTargets(
      evidenceTargetsFromSteps(steps, viewport.name),
      evidenceTargetsFromAudit({
        tapTargetOffenders: geometry.tapTargetOffenders,
        axeViolations: axe,
      }),
      (input.evidenceTargets ?? []).filter((target) => target.viewport === viewport.name)
    );
    await captureFindingEvidence(page, input.projectId, input.flow.code, viewport.name, targets);
  } catch (error) {
    console.error("No se pudieron capturar las evidencias por hallazgo:", error);
  }

  // A console error from a production chunk names the bundle, not the source:
  // the map turns it into the project file the repairer can open.
  await applySourceMapsToConsoleErrors(context, consoleErrors, input.files, base);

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
    tapTargetOffenders: geometry.tapTargetOffenders,
    cssOrigin,
    brokenImages: geometry.brokenImages,
    brokenImageOffenders: geometry.brokenImageOffenders,
    minInputFontPx: geometry.minInputFontPx,
    clsScore: geometry.clsScore,
    metaViewportOk: geometry.metaViewportOk,
    failure,
    assertFailure,
    sameOriginFailures,
    uncaughtErrors,
    ignoredDevNoise,
    blankPage: isLikelyBlank(geometry),
    beforePath,
    afterPath,
    durationMs: Date.now() - startedAt,
    discovery: discoveryReport,
    declared: declaredCounters,
  };
}

function navigatedAway(before: string, after: string): boolean {
  return !isSameRoute(before, after);
}

async function capture(
  page: Page,
  directory: string,
  flowCode: string,
  phase: "inicio" | "fin",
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

/**
 * One crop per finding, written under the flow's evidence folder. The caller
 * decides the phase: a plain run writes the current state, and the repair route
 * keeps the copy made before the patch as `antes`.
 */
async function captureFindingEvidence(
  page: Page,
  projectId: number,
  flowCode: string,
  viewport: "desktop" | "mobile",
  targets: EvidenceTarget[]
): Promise<void> {
  if (targets.length === 0) return;
  const directory = findingsDirectory(projectId);
  await mkdir(directory, { recursive: true });
  for (const target of targets) {
    const clip = await page.evaluate(readEvidenceClip, { selectors: target.selectors, padding: 16 });
    if (!clip) continue;
    try {
      await page.screenshot({
        path: path.join(directory, findingFileName(flowCode, target.stepId, viewport)),
        clip,
        animations: "disabled",
      });
    } catch {
      // The element may have moved after the scroll: this one has no frame.
    }
  }
}

/**
 * Self-contained on purpose: `page.evaluate` serializes only the function, so a
 * module helper would be renamed by the minifier and fail in the prod build.
 */
function readEvidenceClip(args: { selectors: string[]; padding: number }) {
  const found: Element[] = [];
  for (const selector of args.selectors) {
    let element: Element | null = null;
    try {
      element = document.querySelector(selector);
    } catch {
      element = null;
    }
    if (!element) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      element.scrollIntoView({ block: "center", inline: "nearest" });
    }
    found.push(element);
  }
  if (found.length === 0) return null;

  const boxes = found
    .map((element) => element.getBoundingClientRect())
    .map((box) => ({ left: box.left, top: box.top, right: box.right, bottom: box.bottom }));
  const area = (box: { left: number; top: number; right: number; bottom: number }) =>
    Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
  const contains = (
    outer: { left: number; top: number; right: number; bottom: number },
    inner: { left: number; top: number; right: number; bottom: number }
  ) => outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right && outer.bottom >= inner.bottom;

  let left = Math.min(...boxes.map((box) => box.left));
  let top = Math.min(...boxes.map((box) => box.top));
  let right = Math.max(...boxes.map((box) => box.right));
  let bottom = Math.max(...boxes.map((box) => box.bottom));

  if (boxes.length === 2) {
    // A layer that sits on top of a control is far bigger than it. Cropping the
    // union would turn the control into a pixel; the control is what has to be
    // seen, with the layer tinting it.
    const [first, second] = boxes;
    if (contains(second, first) && area(second) > area(first) * 4) {
      ({ left, top, right, bottom } = first);
    } else if (contains(first, second) && area(first) > area(second) * 4) {
      ({ left, top, right, bottom } = second);
    }
  }

  const x = Math.max(0, Math.floor(left - args.padding));
  const y = Math.max(0, Math.floor(top - args.padding));
  const width = Math.min(window.innerWidth - x, Math.ceil(right - left + args.padding * 2));
  const height = Math.min(window.innerHeight - y, Math.ceil(bottom - top + args.padding * 2));
  if (width < 2 || height < 2) return null;
  return { x, y, width, height };
}

interface GeometryReport {
  overflowPx: number;
  offender: { selector: string; widthPx: number; tag: string } | null;
  tapTargetViolations: number;
  /** The elements behind the count, so a repair has something to aim at. */
  tapTargetOffenders: Array<{ selector: string; widthPx: number; heightPx: number; tag: string }>;
  minInputFontPx: number;
  clsScore: number;
  metaViewportOk: boolean;
  elementCount: number;
  visibleTextLength: number;
  brokenImages: number;
  brokenImageOffenders: Array<{ selector: string; src: string }>;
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
    const describe = (element: HTMLElement, widthPx: number) => {
      const testId = element.getAttribute("data-testid");
      // SVG className is an SVGAnimatedString; getAttribute works for both.
      const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
      return {
        selector: testId
          ? `[data-testid="${testId}"]`
          : element.id
            ? `#${element.id}`
            : className
              ? `.${className}`
              : element.tagName.toLowerCase(),
        widthPx: Math.round(widthPx),
        tag: element.tagName.toLowerCase(),
      };
    };
    if (overflowPx > 0) {
      // The element that actually widens the document has the same scrollWidth
      // as documentElement. Inner panels can overflow their own box while
      // staying clipped, so they must not be diagnosed as the page root.
      const documentWidth = document.documentElement.scrollWidth;
      let widestDocumentContainer = 0;
      for (const element of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
        const rect = element.getBoundingClientRect();
        const elementWidth = element.scrollWidth;
        if (
          rect.width === 0 ||
          elementWidth <= expectedWidth + 1 ||
          Math.abs(elementWidth - documentWidth) > 1 ||
          rect.width <= widestDocumentContainer
        ) {
          continue;
        }
        widestDocumentContainer = rect.width;
        offender = describe(element, Math.max(rect.width, elementWidth));
      }

      // No single container spans the document: use the rightmost overflowing
      // box, which still names a concrete id/class instead of a generic tag.
      if (!offender) {
        let rightmost = 0;
        for (const element of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
          const rect = element.getBoundingClientRect();
          if (rect.right > rightmost && rect.right > expectedWidth + 1) {
            rightmost = rect.right;
            offender = describe(element, rect.width);
          }
        }
      }
    }

    let tapTargetViolations = 0;
    const tapTargetOffenders: Array<{ selector: string; widthPx: number; heightPx: number; tag: string }> = [];
    for (const element of Array.from(
      document.querySelectorAll('button, a, input, select, textarea, [role="button"]')
    )) {
      // WCAG 2.5.8 exempts inline links inside a sentence.
      if (element.tagName === "A" && getComputedStyle(element).display === "inline") continue;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.width < minTapTarget || rect.height < minTapTarget) {
        tapTargetViolations += 1;
        // Three is enough to act on; the rest would only repeat the same fix.
        if (tapTargetOffenders.length < 3) {
          const described = describe(element as HTMLElement, rect.width);
          tapTargetOffenders.push({
            selector: described.selector,
            widthPx: described.widthPx,
            heightPx: Math.round(rect.height),
            tag: described.tag,
          });
        }
      }
    }

    let minInputFontPx = 16;
    const fields = Array.from(document.querySelectorAll("input, select, textarea"));
    if (fields.length > 0) {
      minInputFontPx = Math.min(
        ...fields.map((element) => Number.parseFloat(getComputedStyle(element).fontSize) || 16)
      );
    }

    let brokenImages = 0;
    const brokenImageOffenders: Array<{ selector: string; src: string }> = [];
    for (const image of Array.from(document.querySelectorAll<HTMLImageElement>("img"))) {
      const src = image.getAttribute("src") ?? "";
      // A data URI never fails to load, and an image that has not finished
      // loading is not broken: only `complete` with zero natural width is.
      if (!src || src.startsWith("data:")) continue;
      if (image.complete && image.naturalWidth === 0) {
        brokenImages += 1;
        if (brokenImageOffenders.length < 3) {
          brokenImageOffenders.push({ selector: describe(image, image.getBoundingClientRect().width).selector, src: src.slice(0, 200) });
        }
      }
    }

    const viewportMeta = document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "";

    return {
      overflowPx,
      offender,
      tapTargetViolations,
      tapTargetOffenders,
      minInputFontPx,
      clsScore: Number((window as unknown as { __qaCls?: number }).__qaCls ?? 0),
      metaViewportOk: /width\s*=\s*device-width/i.test(viewportMeta),
      elementCount: document.querySelectorAll("body *").length,
      visibleTextLength: (document.body.innerText ?? "").trim().length,
      brokenImages,
      brokenImageOffenders,
    };
    },
    { expectedWidth: deviceWidth, minTapTarget: MIN_TAP_TARGET_PX }
  );
}

interface CdpStyleSheetHeader {
  styleSheetId: string;
  sourceURL?: string;
}

interface CdpMatchedRule {
  rule?: {
    selectorList?: { text?: string };
    styleSheetId?: string;
    style?: { range?: { startLine?: number }; cssProperties?: Array<{ name?: string }> };
  };
}

/**
 * Resolves console errors that point into compiled chunks through their source
 * maps. Only same-origin scripts are fetched, each chunk and map once, and an
 * error whose chunk has no usable map keeps its original frame.
 */
async function applySourceMapsToConsoleErrors(
  context: BrowserContext,
  errors: ConsoleEvent[],
  files: Array<{ filePath: string; content: string }>,
  base: string
): Promise<void> {
  await resolveConsoleErrorsViaSourceMaps({
    errors,
    files,
    fetch: (url) => context.request.get(url),
    accept: (url) => isSameOriginRequest(base, url),
  });
}

/**
 * Asks the browser which CSS rules matched the overflowing element and resolves
 * their stylesheets to the audited project. Returns null when nothing maps to a
 * project file (a compiled chunk names no source); the heuristic lookup stays
 * as the fallback.
 */
async function locateCssOrigin(
  context: BrowserContext,
  page: Page,
  selector: string,
  files: Array<{ filePath: string; content: string }>
): Promise<CssRuleOrigin | null> {  if (!selector) return null;
  let session: Awaited<ReturnType<BrowserContext["newCDPSession"]>> | null = null;
  try {
    session = await context.newCDPSession(page);
    const sheets: Record<string, string> = {};
    session.on("CSS.styleSheetAdded", (event: { header?: CdpStyleSheetHeader }) => {
      const header = event.header;
      if (header?.styleSheetId) sheets[header.styleSheetId] = header.sourceURL ?? "";
    });
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await session.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    if (!nodeId) return null;
    const { matchedCSSRules } = await session.send("CSS.getMatchedStylesForNode", { nodeId });
    const rules: MatchedCssRule[] = ((matchedCSSRules ?? []) as CdpMatchedRule[]).map((matched) => ({
      selectorText: matched.rule?.selectorList?.text ?? "",
      properties: (matched.rule?.style?.cssProperties ?? [])
        .map((property) => String(property.name ?? "").toLowerCase())
        .filter(Boolean),
      styleSheetId: matched.rule?.styleSheetId,
      startLine: matched.rule?.style?.range?.startLine,
    }));
    return pickCssOrigin(rules, sheets, files);
  } catch {
    return null;
  } finally {
    await session?.detach().catch(() => undefined);
  }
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
  const assertFailed = mobile.assertFailure ?? desktop.assertFailure;
  // The flow verdict follows the first failure of either kind.
  const firstFailure = failed ?? assertFailed;
  const axeViolations = [...desktop.axe, ...mobile.axe];
  const seriousAxe = axeViolations.filter((v) => v.impact === "critical" || v.impact === "serious");

  // A defect that exists only while an interaction is active is gone by the
  // time the flow ends. The per-step snapshots are the only place it survives.
  const measuredSteps = [...desktop.steps, ...mobile.steps].filter((step) => step.measurement);
  const worstStep = measuredSteps.reduce<FlowStep | null>((worst, step) => {
    if (!worst) return step;
    return step.measurement!.overflowPx > worst.measurement!.overflowPx ? step : worst;
  }, null);
  const stepOverflowPx = worstStep?.measurement?.overflowPx ?? 0;
  const stepSeriousAxe = measuredSteps.reduce((max, step) => Math.max(max, step.measurement!.seriousAxe), 0);

  const pageOverflowPx = Math.max(desktop.overflowPx, mobile.overflowPx);
  const overflowPx = Math.max(pageOverflowPx, stepOverflowPx);
  const seriousAxeCount = Math.max(seriousAxe.length, stepSeriousAxe);
  const contrastOnly =
    seriousAxeCount > 0 && seriousAxe.length > 0 && seriousAxe.every((v) => v.ruleId === "color-contrast");

  const sameOriginFailures = [...desktop.sameOriginFailures, ...mobile.sameOriginFailures];
  const uncaughtErrors = [...desktop.uncaughtErrors, ...mobile.uncaughtErrors];
  const ignoredDevNoise = desktop.ignoredDevNoise + mobile.ignoredDevNoise;
  // The verdict only counts what the declared flow caused. A probe's 4xx or
  // exception is reported on the probe (ADVERTENCIA) and would otherwise fail a
  // flow for an experiment nobody asked the page to survive.
  const declaredFailures = [
    ...desktop.sameOriginFailures.slice(0, desktop.declared.failures),
    ...mobile.sameOriginFailures.slice(0, mobile.declared.failures),
  ];
  const declaredUncaught = [
    ...desktop.uncaughtErrors.slice(0, desktop.declared.uncaught),
    ...mobile.uncaughtErrors.slice(0, mobile.declared.uncaught),
  ];
  const declaredConsoleCount =
    Math.min(desktop.consoleErrors.length, desktop.declared.console) +
    Math.min(mobile.consoleErrors.length, mobile.declared.console);
  const { status: derivedStatus, errorType: derivedErrorType } = deriveFlowStatus({
    stepFailed: Boolean(firstFailure),
    sameOriginFailures: declaredFailures,
    uncaughtErrors: declaredUncaught,
    consoleErrorCount: declaredConsoleCount,
    overflowPx,
    seriousAxeCount,
    contrastOnly,
    tapTargetViolations: mobile.tapTargetViolations,
    brokenImages: desktop.brokenImages + mobile.brokenImages,
    blankPage: desktop.blankPage || mobile.blankPage,
  });
  // Etapa 2 measures do not change the arithmetic above, but they are findings:
  // an OK next to a covered control would be the false green this project
  // already fixed twice.
  const discoveryWarning = [...desktop.steps, ...mobile.steps].some(
    (step) => step.origin === "discovered" && step.status === "ADVERTENCIA"
  );
  const status = discoveryWarning && derivedStatus === "OK" ? "ADVERTENCIA" : derivedStatus;

  // A failed assert_visual is a layout verdict, not a calculation bug: the
  // repair agent reads errorType to decide what to fix.
  const failedAction = firstFailure
    ? input.flow.steps[firstFailure.stepIndex]?.action
    : undefined;
  const errorType = failedAction === "assert_visual" && overflowPx > 0 ? "visual_layout" : derivedErrorType;

  // The interaction snapshot wins when it is at least as large as the resting
  // page: it carries the selector that produced it. When the pointer stays over
  // the element, the final measurement sees the same overflow with no owner.
  const stepIsSource = Boolean(
    worstStep?.measurement && stepOverflowPx > 0 && stepOverflowPx >= pageOverflowPx
  );
  // A step without an owner is not evidence: falling back to the mobile
  // offender is honest, inventing one from an empty selector is not.
  const stepOffender =
    stepIsSource && (worstStep!.measurement!.offenderSelector || worstStep!.measurement!.offenderTag)
      ? {
          selector: worstStep!.measurement!.offenderSelector ?? "",
          tag: worstStep!.measurement!.offenderTag ?? "",
        }
      : null;
  const offender =
    stepOffender ??
    (mobile.offender
      ? { selector: mobile.offender.selector, tag: mobile.offender.tag, widthPx: mobile.offender.widthPx }
      : null);

  // The browser's matched rule (CDP) wins over the text search when it resolves
  // to a project file; the heuristic stays as fallback for compiled chunks or a
  // state CDP could not resolve. The viewport that owned the overflow decides
  // which run's origin applies, since the two viewports report different
  // selector spellings for the same element.
  const sourceRun = stepIsSource && worstStep?.measurement?.viewport === "desktop" ? desktop : mobile;
  const cdpOrigin = sourceRun.cssOrigin;
  const layoutRoot = cdpOrigin ?? findLayoutRoot(input.files, offender);
  const failingFile = findFailingFileFromStep(firstFailure, input.files, input.flow.steps);

  const overflowViewportWidth =
    stepIsSource && worstStep?.measurement?.viewport === "desktop" ? 1280 : 375;
  const visualIssue: VisualIssue | null =
    overflowPx > 0 && offender
      ? {
          viewport: stepIsSource
            ? `${worstStep!.measurement!.viewport} · paso ${worstStep!.order} (${worstStep!.action})`
            : "375×812 (Mobile Chromium)",
          kind: "overflow",
          selector: offender.selector,
          metric: "documentElement.scrollWidth",
          expected: `≤ ${overflowViewportWidth}px`,
          measured: `${overflowViewportWidth + overflowPx}px (+${overflowPx}px)`,
          details: stepIsSource
            ? `${offender.tag || offender.selector} excede el viewport en el estado que deja el paso ${worstStep!.order} (${worstStep!.label}).`
            : `${offender.tag} mide ${mobile.offender?.widthPx ?? "?"}px y excede el viewport móvil.`,
        }
      : null;

  const mobileAudit: MobileAuditResult = {
    viewport: "375×812",
    devicePreset: "Chromium headless · 375×812 · DPR 2x · hasTouch",
    status:
      mobile.overflowPx > 0 ||
      mobile.tapTargetViolations > 0 ||
      mobile.brokenImages > 0 ||
      mobile.minInputFontPx < 16 ||
      mobile.clsScore > 0.1 ||
      !mobile.metaViewportOk
        ? "ADVERTENCIA"
        : "OK",
    overflowPx: mobile.overflowPx,
    tapTargetViolations: mobile.tapTargetViolations,
    brokenImages: mobile.brokenImages,
    brokenImageOffenders: mobile.brokenImageOffenders,
    minInputFontPx: mobile.minInputFontPx,
    metaViewportOk: mobile.metaViewportOk,
    clsScore: Number(mobile.clsScore.toFixed(3)),
    checks: buildMobileChecks(mobile),
  };

  const summary = buildSummary({
    flow: input.flow,
    status,
    failed: firstFailure,
    overflowPx,
    offender,
    layoutRoot,
    seriousAxe,
    seriousAxeCount,
    stepContext:
      stepIsSource && worstStep
        ? {
            order: worstStep.order,
            label: worstStep.label,
            action: worstStep.action,
            viewport: worstStep.measurement!.viewport,
          }
        : null,
    axeViolations,
    sameOriginFailures,
    uncaughtErrors,
    consoleErrorCount: desktop.consoleErrors.length + mobile.consoleErrors.length,
    blankPage: desktop.blankPage || mobile.blankPage,
    mobileAudit,
    durationMs,
  });

  // The evidence pair must show the viewport where the defect was measured.
  // A hover-only overflow is invisible in the mobile pair: the interaction does
  // not exist on touch, so both frames are the same resting page.
  const evidenceViewport = chooseEvidenceViewport({
    stepViewport: stepIsSource ? worstStep!.measurement!.viewport : null,
    desktopOverflowPx: desktop.overflowPx,
    mobileOverflowPx: mobile.overflowPx,
  });
  const evidenceRun = evidenceViewport === "desktop" ? desktop : mobile;
  // Evidence only: the number says how much the page changed between the two
  // captures. It never moves the verdict — an open tooltip changes pixels too.
  const pixelDiff = await diffCapturedPngs(evidenceRun.beforePath, evidenceRun.afterPath);

  const evidence = {
    sceneKey: `live-${input.flow.code.toLowerCase()}`,
    viewport: evidenceViewport,
    dimensions: evidenceViewport === "desktop" ? "1280×720" : "375×812",
    // The UI consumes these through /api/snapshots, which serves the real file
    // from disk and falls back to the synthesized PNG when missing.
    beforePath: input.flow.id > 0 ? `/api/snapshots/${input.flow.id}/before.png` : "",
    afterPath: input.flow.id > 0 && evidenceRun.afterPath ? `/api/snapshots/${input.flow.id}/after.png` : null,
    hasBeforeCapture: Boolean(evidenceRun.beforePath),
    hasAfterCapture: Boolean(evidenceRun.afterPath),
    beforeCapturedAt: new Date().toISOString(),
    afterCapturedAt: evidenceRun.afterPath ? new Date().toISOString() : null,
    pixelDiffPercent: pixelDiff?.pixelDiffPercent ?? null,
    changedPixels: pixelDiff?.changedPixels ?? null,
    captionBefore: `Captura real de ${input.flow.route} antes de ejecutar los pasos.`,
    captionAfter: `Captura real de ${input.flow.route} al terminar la corrida, con el peor probe todavía activo.`,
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
            // A read never sends a whole large file, so the forecast follows the
            // window budget instead of the file size.
            return acc + (file ? Math.min(file.estimatedTokens, FILE_WINDOW_TOKENS) : 180);
          }, 0),
    diagnostics: {
      summary,
      errorType,
      rootFile: layoutRoot?.filePath ?? failingFile?.filePath,
      errorLine: layoutRoot?.line ?? failingFile?.line,
      errorSnippet: layoutRoot?.snippet ?? failingFile?.snippet ?? failed?.message,
      desktopStatus: desktopVerdict(desktop),
      discovery: mergeDiscovery(desktop.discovery, mobile.discovery),
      consoleErrors: dedupeConsole([...desktop.consoleErrors, ...mobile.consoleErrors]).slice(0, 8),
      networkEvents: [...mobile.networkEvents].slice(0, 12),
      domMutations: [],
      visualIssue,
      axeViolations,
      mobileAudit,
      tapTargetOffenders: mobile.tapTargetOffenders.map((target) => {
        const layout = findLayoutRoot(input.files, { selector: target.selector, tag: target.tag });
        return {
          ...target,
          ...(layout ? { filePath: layout.filePath, line: layout.line } : {}),
        };
      }),
      visualEvidence: evidence,
      heuristicNotes: `Ejecución real con ${resolution.source} · ${resolution.executablePath}${
        ignoredDevNoise > 0
          ? ` · ${ignoredDevNoise} mensaje(s) del servidor de desarrollo (HMR) ignorados`
          : ""
      }`,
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
      id: "broken-images",
      label: "Imágenes cargadas",
      pass: run.brokenImages === 0,
      measured: run.brokenImages === 0 ? "0 imágenes rotas" : `${run.brokenImages} imagen(es) rota(s)`,
      expected: "0 imágenes rotas",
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

function desktopVerdict(run: ViewportRun): "OK" | "ADVERTENCIA" | "FALLIDO" {
  const stepOverflow = run.steps.reduce((max, step) => Math.max(max, step.measurement?.overflowPx ?? 0), 0);
  const stepAxe = run.steps.some((step) => (step.measurement?.seriousAxe ?? 0) > 0);
  if (run.failure || run.assertFailure) return "FALLIDO";
  // A covered control or a lost focus does not overflow and does not trip axe,
  // but it is a measured defect: the verdict cannot call it OK.
  const discoveryWarning = run.steps.some((step) => step.origin === "discovered" && step.status === "ADVERTENCIA");
  if (stepOverflow > 0 || run.overflowPx > 0 || stepAxe || discoveryWarning) return "ADVERTENCIA";
  return "OK";
}

function mergeDiscovery(
  desktop: DiscoveryReport | null,
  mobile: DiscoveryReport | null
): DiscoveryReport | undefined {
  const items = [...(desktop?.items ?? []), ...(mobile?.items ?? [])];
  if (items.length === 0) return undefined;
  return {
    tested: items.filter((item) => item.outcome === "tested").length,
    noEffect: items.filter((item) => item.outcome === "no-effect").length,
    cut: items.filter((item) => item.outcome === "budget").length,
    budgetExhausted: Boolean(desktop?.budgetExhausted || mobile?.budgetExhausted),
    remaining: items.filter((item) => item.outcome === "budget").length,
    items,
  };
}

function mergeSteps(desktop: FlowStep[], mobile: FlowStep[]): FlowStep[] {
  const mobileById = new Map(mobile.map((step) => [step.id, step]));
  const used = new Set<string>();
  const merged = desktop.map((step) => {
    const counterpart = mobileById.get(step.id);
    if (!counterpart) return step;
    used.add(step.id);
    // OMITIDO ranks below OK: a hover that only ran on desktop keeps its
    // desktop result instead of being marked as not applicable everywhere.
    const status = worstStepStatus(step.status, counterpart.status);
    const worst = status !== step.status ? counterpart : step;
    // Keep the measurement that found the most: a mobile-only overflow must not
    // be hidden by a clean desktop run of the same step.
    const measurement =
      (counterpart.measurement?.overflowPx ?? -1) > (step.measurement?.overflowPx ?? -1)
        ? counterpart.measurement
        : step.measurement;
    return {
      ...step,
      status,
      errorMsg: worst.errorMsg,
      skipReason: worst.skipReason,
      probeEffect: worst.probeEffect ?? step.probeEffect,
      matchNote: worst.matchNote ?? step.matchNote,
      durationMs: Math.max(step.durationMs, counterpart.durationMs),
      ...(measurement ? { measurement } : {}),
    };
  });
  for (const step of mobile) {
    if (!used.has(step.id)) merged.push(step);
  }
  return merged;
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
  offender: { selector: string; tag?: string; widthPx?: number } | null;
  layoutRoot: { filePath: string; line: number; snippet: string } | null;
  seriousAxe: AxeViolation[];
  seriousAxeCount: number;
  stepContext: { order: number; label: string; action: string; viewport: string } | null;
  axeViolations: AxeViolation[];
  sameOriginFailures: NetworkEvent[];
  uncaughtErrors: string[];
  consoleErrorCount: number;
  blankPage: boolean;
  mobileAudit: MobileAuditResult;
  durationMs: number;
}): string {
  const {
    flow,
    status,
    failed,
    overflowPx,
    offender,
    layoutRoot,
    seriousAxe,
    seriousAxeCount,
    stepContext,
    axeViolations,
    sameOriginFailures,
    uncaughtErrors,
    consoleErrorCount,
    blankPage,
    mobileAudit,
    durationMs,
  } = params;

  if (status === "OK") {
    return `${flow.code} ${flow.route} ejecutado en Chromium real (Desktop 1280×720 + Mobile 375×812): ${flow.steps.length} pasos OK, 0 violaciones axe-core, sin overflow. ${durationMs}ms.`;
  }

  if (failed) {
    return `Paso ${failed.stepIndex + 1} de ${flow.code} falló en ${flow.route}: ${failed.message}`;
  }

  if (sameOriginFailures.length > 0) {
    const sample = sameOriginFailures
      .slice(0, 3)
      .map((event) => `${event.method} ${event.url} → ${event.status || event.error || "sin respuesta"}`)
      .join(" · ");
    return `${flow.code} ${flow.route}: la app respondió con error en ${sameOriginFailures.length} pedido(s) propios (${sample}). Ningún paso falló, pero el flujo no funcionó.`;
  }

  if (uncaughtErrors.length > 0) {
    return `${flow.code} ${flow.route}: excepción no capturada en el navegador → ${uncaughtErrors[0]}`;
  }

  if (blankPage) {
    return `${flow.code} ${flow.route}: la página cargó pero no es la aplicación (cuerpo casi vacío). Ningún paso falló y ningún pedido devolvió error, pero no hay app que auditar.`;
  }

  if (overflowPx > 0) {
    const origin = layoutRoot
      ? ` Origen: ${layoutRoot.filePath}:${layoutRoot.line} → ${layoutRoot.snippet}`
      : "";
    const when = stepContext
      ? ` al terminar el paso ${stepContext.order} (${stepContext.action}: ${stepContext.label}) en ${stepContext.viewport}`
      : "";
    const width = stepContext?.viewport === "desktop" ? 1280 : 375;
    const size = offender?.widthPx ? ` mide ${offender.widthPx}px` : "";
    return `Overflow horizontal de ${overflowPx}px en ${flow.route}${when} (${offender?.selector ?? "elemento sin identificar"}${size} y el viewport es ${width}px).${origin}`;
  }

  if (seriousAxeCount > 0) {
    const rules = [...new Set(seriousAxe.map((violation) => violation.ruleId))].join(", ");
    return `${flow.code} ${flow.route}: ${axeViolations.length} violaciones axe-core (${rules || "detectadas en un paso"}).`;
  }

  const failedChecks = mobileAudit.checks.filter((check) => !check.pass);
  if (failedChecks.length === 0) {
    return `${flow.code} ${flow.route}: sin errores funcionales; ${consoleErrorCount} mensaje(s) de error en consola.`;
  }
  const details = failedChecks.map((check) => `${check.label}: ${check.measured}`).join(" · ");
  return `${flow.code} ${flow.route} sin errores funcionales, con ${failedChecks.length} alerta(s) de auditoría móvil${details ? ` → ${details}` : ""}.`;
}
