import type { FlowStep, NetworkEvent, StepMeasurement } from "@/db/schema";

/**
 * Declarative assertions are evaluated here, away from Playwright and the
 * database, so a wrong `expected` can be tested without a browser.
 *
 * Every evaluator fails closed: an expression it does not understand is a
 * failed step, never a silent pass. A step that says "verify" and returns OK
 * without verifying is exactly the defect this module exists to remove.
 */

export type StepStatus = FlowStep["status"];

/**
 * `OMITIDO` ranks below `OK`: a step that did not run in this viewport (hover
 * on a touch device) must not win over a step that ran and passed, nor hide a
 * failure from the other viewport.
 */
const STATUS_RANK: Record<StepStatus, number> = {
  OMITIDO: -1,
  OK: 0,
  ADVERTENCIA: 1,
  FALLIDO: 2,
};

export function worstStepStatus(a: StepStatus, b: StepStatus): StepStatus {
  return STATUS_RANK[b] > STATUS_RANK[a] ? b : a;
}

export type ScrollOffset = "top" | "bottom" | number;

export interface ScrollPlan {
  ok: true;
  offset: ScrollOffset;
}

export interface ScrollError {
  ok: false;
  reason: string;
}

/**
 * `value` for a scroll step: `top`, `bottom` or a pixel count (`240px` / `240`).
 * Anything else fails instead of guessing a direction.
 */
export function parseScrollValue(raw: string | undefined): ScrollPlan | ScrollError {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) {
    return { ok: false, reason: "scroll necesita top, bottom o un número de píxeles en `value`." };
  }
  if (value === "top" || value === "bottom") {
    return { ok: true, offset: value };
  }
  const px = /^(\d{1,6})\s*(?:px)?$/.exec(value);
  if (!px) {
    return { ok: false, reason: `scroll no entiende «${raw}»: usá top, bottom o <n>px.` };
  }
  return { ok: true, offset: Number(px[1]) };
}

export interface AssertionResult {
  pass: boolean;
  reason: string;
}

function compact(text: string, limit = 120): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > limit ? `${single.slice(0, limit)}…` : single;
}

/**
 * `expected` for `assert_text`: bare text means "contains"; `equals:` demands an
 * exact match after trimming. Empty `expected` is a failure, not a no-op.
 */
export function evaluateAssertText(actualText: string, expected: string | undefined): AssertionResult {
  const raw = (expected ?? "").trim();
  if (!raw) {
    return { pass: false, reason: "assert_text sin `expected`: no hay nada que comparar." };
  }

  if (raw.toLowerCase().startsWith("equals:")) {
    const wanted = raw.slice("equals:".length).trim();
    if (!wanted) {
      return { pass: false, reason: "assert_text con `equals:` vacío." };
    }
    return actualText.trim() === wanted
      ? { pass: true, reason: `texto igual a «${compact(wanted)}».` }
      : { pass: false, reason: `se esperaba «${compact(wanted)}» y el DOM dice «${compact(actualText) || "(vacío)"}».` };
  }

  const wanted = raw.toLowerCase().startsWith("contains:") ? raw.slice("contains:".length).trim() : raw;
  if (!wanted) {
    return { pass: false, reason: "assert_text con `contains:` vacío." };
  }
  return actualText.includes(wanted)
    ? { pass: true, reason: `texto contiene «${compact(wanted)}».` }
    : { pass: false, reason: `«${compact(wanted)}» no aparece en el DOM («${compact(actualText) || "(vacío)"}»).` };
}

/**
 * `expected` for `assert_network`, evaluated over the traffic the page already
 * produced: `no-errors`, `status:<n>` or `count:<n>`.
 *
 * `no-errors` looks at the app's own failures (4xx/5xx and requests that never
 * answered); `status` and `count` look at every recorded response. Third-party
 * errors are not the app's defect, which is why they are excluded from
 * `no-errors`.
 */
export function evaluateAssertNetwork(
  observed: { events: NetworkEvent[]; failures: NetworkEvent[] },
  expected: string | undefined
): AssertionResult {
  const raw = (expected ?? "").trim().toLowerCase();
  if (!raw) {
    return { pass: false, reason: "assert_network sin `expected`: no hay nada que comparar." };
  }

  if (raw === "no-errors") {
    const bad = observed.failures[0];
    return bad
      ? {
          pass: false,
          reason: `red con error: ${bad.method} ${bad.url} → ${bad.status === 0 ? bad.error ?? "sin respuesta" : bad.status}.`,
        }
      : { pass: true, reason: "ningún pedido propio devolvió error." };
  }

  const status = /^status:(\d{3})$/.exec(raw);
  if (status) {
    const wanted = Number(status[1]);
    return observed.events.some((event) => event.status === wanted)
      ? { pass: true, reason: `hubo una respuesta ${wanted}.` }
      : { pass: false, reason: `ninguna respuesta devolvió ${wanted}.` };
  }

  const count = /^count:(\d+)$/.exec(raw);
  if (count) {
    const wanted = Number(count[1]);
    return observed.events.length >= wanted
      ? { pass: true, reason: `${observed.events.length} respuesta(s) (se pedían ${wanted}).` }
      : { pass: false, reason: `${observed.events.length} respuesta(s), se pedían ${wanted}.` };
  }

  return {
    pass: false,
    reason: `assert_network no entiende «${expected}»: usá no-errors, status:<n> o count:<n>.`,
  };
}

/** The only target size the runner measures; another number would be a lie. */
export const MEASURED_MIN_TARGET_PX = 24;

/**
 * Which viewport the before/after evidence pair should show.
 *
 * A hover-only overflow has identical mobile frames — the interaction does not
 * exist on touch — so showing mobile puts two clean pictures next to a FALLIDO
 * verdict. The pair follows the viewport that produced the defect.
 */
export function chooseEvidenceViewport(input: {
  /** Viewport of the step measurement that owns the defect, if any. */
  stepViewport: "desktop" | "mobile" | null;
  desktopOverflowPx: number;
  mobileOverflowPx: number;
}): "desktop" | "mobile" {
  if (input.stepViewport === "desktop") return "desktop";
  if (input.stepViewport === "mobile") return "mobile";
  return input.desktopOverflowPx > input.mobileOverflowPx ? "desktop" : "mobile";
}

/**
 * `expected` for `assert_visual`, evaluated over the measurement of the previous
 * step: `overflow=0`, `axe=0` or `targets>=24`.
 */
export function evaluateAssertVisual(
  measurement: StepMeasurement | undefined,
  expected: string | undefined
): AssertionResult {
  const raw = (expected ?? "").trim().toLowerCase();
  if (!raw) {
    return { pass: false, reason: "assert_visual sin `expected`: no hay nada que comparar." };
  }
  if (!measurement) {
    return {
      pass: false,
      reason: "assert_visual sin medición previa: poné un hover, scroll, click o goto antes.",
    };
  }
  if (measurement.axeSkipped) {
    return { pass: false, reason: "assert_visual sin axe: se alcanzó el tope de análisis por corrida." };
  }

  if (raw === "overflow=0") {
    return measurement.overflowPx === 0
      ? { pass: true, reason: "sin overflow horizontal." }
      : {
          pass: false,
          reason: `overflow de ${measurement.overflowPx}px en ${measurement.offenderSelector ?? "el documento"}.`,
        };
  }

  if (raw === "axe=0") {
    return measurement.seriousAxe === 0
      ? { pass: true, reason: "sin violaciones axe serious/critical." }
      : { pass: false, reason: `${measurement.seriousAxe} violación(es) axe serious/critical.` };
  }

  const targets = /^targets>=(\d+)$/.exec(raw);
  if (targets) {
    const wanted = Number(targets[1]);
    if (wanted !== MEASURED_MIN_TARGET_PX) {
      return {
        pass: false,
        reason: `targets>=${wanted} no se mide: el runner mide ${MEASURED_MIN_TARGET_PX}px.`,
      };
    }
    return measurement.tapTargetViolations === 0
      ? { pass: true, reason: `todos los targets ≥ ${MEASURED_MIN_TARGET_PX}px.` }
      : {
          pass: false,
          reason: `${measurement.tapTargetViolations} elemento(s) por debajo de ${MEASURED_MIN_TARGET_PX}px.`,
        };
  }

  return {
    pass: false,
    reason: `assert_visual no entiende «${expected}»: usá overflow=0, axe=0 o targets>=24.`,
  };
}
