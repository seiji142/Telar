import type { FlowDiagnostics, NetworkEvent } from "@/db/schema";

export type FlowStatus = "OK" | "ADVERTENCIA" | "FALLIDO";
export type FlowErrorType = FlowDiagnostics["errorType"];

/**
 * Signals collected by a real browser run. Kept free of browser, database and
 * framework imports so the verdict rule can be tested on its own.
 */
export interface FlowStatusSignals {
  /** A flow step threw before completing (selector missing, timeout, ...). */
  stepFailed: boolean;
  /** Responses at or above 400, plus failed requests, issued to the app itself. */
  sameOriginFailures: NetworkEvent[];
  /** Uncaught exceptions raised by the page (`pageerror`), not logged warnings. */
  uncaughtErrors: string[];
  /** `console.error` calls, which include framework noise and are not failures. */
  consoleErrorCount: number;
  overflowPx: number;
  seriousAxeCount: number;
  /** True when every serious axe rule is `color-contrast`. */
  contrastOnly: boolean;
  tapTargetViolations: number;
  /** Optional so older callers and tests need not carry it; absent means none. */
  brokenImages?: number;
  /** The page rendered but it is not the app: a stub, an error notice, a blank body. */
  blankPage: boolean;
}

/**
 * Blank means no visible content, not merely a small DOM. A valid minimal page
 * can have few elements and still present meaningful text or working controls.
 */
export function isLikelyBlank(body: { elementCount: number; visibleTextLength: number }): boolean {
  return body.elementCount < 5 && body.visibleTextLength === 0;
}

/** A response counts as a failure only when it came back 400+ or never arrived. */
function isFailure(event: NetworkEvent): boolean {
  return event.status === 0 || event.status >= 400;
}

/**
 * Dev-server chatter is not a defect of the audited app. Next's client opens a
 * WebSocket to `/_next/hmr` for Fast Refresh; a headless Chromium that is not
 * watching the bundle logs the failed handshake as a console error, and the flow
 * stayed in ADVERTENCIA forever with nothing to repair.
 *
 * Only the dev endpoints are listed: a failed request to a real app resource is
 * still a finding, in prod or in dev.
 */
const DEV_SERVER_NOISE: RegExp[] = [
  /WebSocket connection to '[^']*\/(_next|__nextjs)[^']*' failed/i,
  /\/_next\/webpack-hmr/i,
  /\[next\.js\]\[hmr\]/i,
];

export function isDevServerNoise(message: string): boolean {
  return DEV_SERVER_NOISE.some((pattern) => pattern.test(message));
}

/** The app's own endpoints; a third-party 404 is not a defect in the app. */
export function isSameOriginRequest(baseUrl: string, requestUrl: string): boolean {
  try {
    return new URL(requestUrl).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

/**
 * Did the page stay on the same route? Origin, path **and query**: a query
 * change reloads the DOM too, so the census it produced is stale.
 */
export function isSameRoute(before: string, after: string): boolean {
  try {
    const left = new URL(before);
    const right = new URL(after);
    return left.origin === right.origin && left.pathname === right.pathname && left.search === right.search;
  } catch {
    return false;
  }
}

export interface CounterSnapshot {
  failures: number;
  uncaught: number;
  console: number;
}

/**
 * What the flow itself caused: every event minus the ones the discovery probes
 * produced while the `discover` block ran.
 *
 * The runner used to take a prefix snapshot at the discover marker, so a declared
 * step ordered *after* the marker (a human-edited flow) was ignored, and a flow
 * with no marker counted nothing at all. The difference is order-independent.
 * Clamped at zero because the listeners cap their lists.
 */
export function declaredCounters(total: CounterSnapshot, discovery: CounterSnapshot): CounterSnapshot {
  return {
    failures: Math.max(0, total.failures - discovery.failures),
    uncaught: Math.max(0, total.uncaught - discovery.uncaught),
    console: Math.max(0, total.console - discovery.console),
  };
}

/**
 * Decides a flow verdict from what the browser actually observed.
 *
 * The ladder is ordered by how much the signal proves. A failed step, a 4xx/5xx
 * from the app itself or an uncaught exception mean the flow did not work, so
 * they outrank visual findings. Everything else is a warning: a logged
 * `console.error` never proves the flow broke, which is why it cannot be the
 * only reason a flow fails.
 *
 * This exists because a verdict built only from step failures, overflow and axe
 * reported `OK` for an app that answered every API call with 403 and rendered
 * an authentication error screen.
 */
export function deriveFlowStatus(signals: FlowStatusSignals): {
  status: FlowStatus;
  errorType: FlowErrorType;
} {
  const hardNetworkFailures = signals.sameOriginFailures.filter(isFailure);

  if (signals.stepFailed) {
    return {
      status: "FALLIDO",
      errorType:
        hardNetworkFailures.length > 0
          ? "network_validation"
          : signals.uncaughtErrors.length > 0
            ? "runtime_js"
            : "logic_calculation",
    };
  }

  if (hardNetworkFailures.length > 0) {
    return { status: "FALLIDO", errorType: "network_validation" };
  }

  if (signals.uncaughtErrors.length > 0) {
    return { status: "FALLIDO", errorType: "runtime_js" };
  }

  if (signals.blankPage) {
    return { status: "FALLIDO", errorType: "render_failure" };
  }

  if (signals.overflowPx > 0) {
    return { status: "ADVERTENCIA", errorType: "visual_layout" };
  }

  if (signals.seriousAxeCount > 0) {
    return {
      status: "ADVERTENCIA",
      errorType: signals.contrastOnly ? "visual_contrast" : "none",
    };
  }

  if (signals.tapTargetViolations > 0 || signals.consoleErrorCount > 0 || (signals.brokenImages ?? 0) > 0) {
    return { status: "ADVERTENCIA", errorType: "none" };
  }

  return { status: "OK", errorType: "none" };
}
