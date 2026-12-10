/**
 * Expands a `discover` marker into concrete probes. Geometry first. One axe
 * confirmation for the worst probe that actually changed something.
 *
 * This module must not import the Groq client. Ranking and the click policy
 * live next to it and are pure.
 */

import type { Page } from "playwright-core";
import type { DiscoveryItem, DiscoveryReport, FlowStep, ProjectFileRecord, SkipReason } from "@/db/schema";
import { classifyClick, type ClickTarget } from "@/lib/discovery/click-policy";
import { offenderFromDelta, openedContainers, SUBTREE_NODE_CAP, type NodeSnap } from "@/lib/discovery/delta";
import {
  readClippedText,
  readRevealedCoverage,
  readSnap,
  readToggleState,
  readUnreachableControls,
  type ClippedText,
  type CoverageFinding,
  type GeometrySnap,
} from "@/lib/discovery/page-probes";
import { focusFindingLabel, skipReasonLabel } from "@/lib/discovery/labels";
import { describeSignals, signalDelta, type ProbeSignals } from "@/lib/discovery/signals";
import {
  COVERAGE_CHECKS_PER_PROBE,
  DISCOVERY_LIMITS,
  discoveryOutcome,
  discoveryStepId,
  planProbes,
  priorFindingSelectors,
  type PlannedProbe,
} from "@/lib/discovery/plan";
import { rankHoverCandidates } from "@/lib/discovery/ranker";
import { findLayoutRoot } from "@/lib/layout-diagnosis";

const SHORT_WAIT_MS = 100;
const ANIMATED_WAIT_MS = 350;

export interface ProbeReplay {
  kind: "hover" | "scroll";
  selector: string;
  value: string;
}

export interface DiscoveryExpansion {
  steps: FlowStep[];
  report: DiscoveryReport;
  worstReplay: ProbeReplay | null;
  clickedSelectors: string[];
}

interface Census {
  boxes: Array<{ selector: string; excess: number }>;
  documentScroll: boolean;
  disclosures: string[];
  buttons: string[];
}

export async function expandDiscovery(input: {
  page: Page;
  files: ProjectFileRecord[];
  priorSteps: FlowStep[];
  isMobile: boolean;
  viewport: "desktop" | "mobile";
  deviceWidth: number;
  viewportHeight: number;
  returnUrl: string;
  restOverflowPx: number;
  restTapTargets: number;
  restAxeSignatures: string[];
  confirmAxe: () => Promise<{ serious: number; signatures: string[]; skipped: boolean }>;
  /** Cumulative per-viewport counters; the probe is charged only their growth. */
  signals?: () => ProbeSignals;
}): Promise<DiscoveryExpansion> {
  const started = Date.now();
  const left = () => DISCOVERY_LIMITS.clockMs - (Date.now() - started);
  const ranked = rankHoverCandidates(input.files);
  const census = await input.page.evaluate(readCensus, {
    viewportHeight: input.viewportHeight,
    cap: SUBTREE_NODE_CAP,
  });
  const hoverSelectors = ranked.candidates.slice(0, DISCOVERY_LIMITS.hover).map((hover) => hover.selector);
  const residual = await input.page.evaluate(excludeDescendants, {
    buttons: census.buttons,
    ancestors: hoverSelectors,
    taken: input.priorSteps
      .filter((step) => step.action === "click" && step.origin !== "discovered")
      .map((step) => step.selector),
  });
  const planned = planProbes({
    hovers: ranked.candidates,
    hoverTotal: ranked.total,
    scrollBoxes: census.boxes,
    documentScroll: census.documentScroll,
    disclosures: census.disclosures,
    residualButtons: residual,
    priorSelectors: priorFindingSelectors(input.priorSteps),
    alreadyClicked: input.priorSteps
      .filter((step) => step.action === "click" && step.origin !== "discovered")
      .map((step) => step.selector),
    isMobile: input.isMobile,
  });

  // Discovered probes continue the flow instead of restarting its numbering:
  // the UI reads `order` to lay the steps out, and a second step "1" would put
  // the discovery block above the navigation that produced it. Steps kept from
  // a previous discovery pass do not count: they are re-probed, not repeated.
  const firstOrder =
    input.priorSteps.filter((step) => step.action !== "discover" && step.origin !== "discovered").length + 1;
  const steps: FlowStep[] = [];
  const items: DiscoveryItem[] = [];
  const clickedSelectors: string[] = [];
  let worstReplay: ProbeReplay | null = null;
  let worstOverflow = -1;
  let confirmTarget: FlowStep | null = null;
  const queue = [...planned];
  const cut: PlannedProbe[] = [];
  // Why the queue stopped: the clock ran out, or a navigation invalidated the
  // census. Saying "budget" for both was a lie the report told about itself.
  let cutReason: SkipReason = "budget";

  while (queue.length > 0) {
    if (left() < 200) {
      cut.push(...queue.filter((probe) => probe.dropFirst), ...queue.filter((probe) => !probe.dropFirst));
      break;
    }
    const nextIndex = queue.findIndex((probe) => !probe.dropFirst || left() >= 800);
    if (nextIndex < 0) {
      cut.push(...queue);
      break;
    }
    const [next] = queue.splice(nextIndex, 1);
    const ran = await runProbe(input, next);
    ran.step.order = firstOrder + steps.length;
    steps.push(ran.step);
    items.push(ran.item);
    // A probe that revealed a covered control reports it as its own row.
    for (const extra of ran.extras ?? []) {
      extra.step.order = firstOrder + steps.length;
      steps.push(extra.step);
      items.push(extra.item);
    }
    if (ran.clicked) clickedSelectors.push(next.selector);
    if (ran.step.probeEffect === "changed" && (ran.step.measurement?.overflowPx ?? 0) >= worstOverflow) {
      worstOverflow = ran.step.measurement?.overflowPx ?? 0;
      if (next.kind === "hover" || next.kind === "scroll") {
        worstReplay = { kind: next.kind, selector: next.selector, value: next.value };
        confirmTarget = ran.step;
      }
    }
    if (ran.invalidated) {
      cut.push(...queue);
      cutReason = "navigation";
      break;
    }
  }

  // Keyboard series: desktop only. It runs after the queue because each press
  // depends on where the previous one left the focus.
  if (!input.isMobile && left() >= 200) {
    for (const extra of await runFocusSeries(input, started)) {
      extra.step.order = firstOrder + steps.length;
      steps.push(extra.step);
      items.push(extra.item);
    }
  }

  for (const probe of cut) {
    const step = omittedStep(probe, input.viewport, cutReason, Date.now() - started);
    step.order = firstOrder + steps.length;
    steps.push(step);
    items.push(itemFrom(step, input.viewport));
  }

  if (confirmTarget && left() >= 200) {
    await replay(input.page, {
      kind: confirmTarget.probe!.kind === "scroll" ? "scroll" : "hover",
      selector: confirmTarget.selector,
      value: confirmTarget.value,
    });
    const axe = await input.confirmAxe();
    const novel = axe.signatures.filter((signature) => !input.restAxeSignatures.includes(signature));
    confirmTarget.measurement = {
      ...confirmTarget.measurement!,
      seriousAxe: novel.length > 0 ? axe.serious : confirmTarget.measurement!.seriousAxe,
      ...(axe.skipped ? { axeSkipped: true } : {}),
    };
    if (novel.length > 0 && confirmTarget.status !== "FALLIDO") confirmTarget.status = "ADVERTENCIA";
  } else if (confirmTarget) {
    confirmTarget.measurement = { ...confirmTarget.measurement!, axeSkipped: true };
  }

  rememberAbsentPriors(input, steps, items, firstOrder);
  return {
    steps,
    report: summarize(items, cut.length > 0),
    worstReplay,
    clickedSelectors,
  };
}

function rememberAbsentPriors(
  input: { priorSteps: FlowStep[]; viewport: "desktop" | "mobile"; isMobile: boolean },
  steps: FlowStep[],
  items: DiscoveryItem[],
  firstOrder: number
): void {
  const kept = new Set(steps.map((step) => step.selector));
  // A control the flow already handles is not "absent": it stopped being a
  // discovery candidate because its own step owns it.
  const ownedByFlow = new Set(
    input.priorSteps.filter((step) => step.origin !== "discovered").map((step) => step.selector)
  );
  for (const prior of input.priorSteps) {
    if (prior.origin !== "discovered" || prior.action === "discover") continue;
    if (ownedByFlow.has(prior.selector)) continue;
    // A click the census no longer proposes is either owned by the flow (its
    // selector may be a prefix of the same control) or gone; reporting "absent"
    // here would blame a button that is still on the page.
    if (prior.action === "click") continue;
    // On touch the hover never had a chance: calling it "absent" would hang the
    // selector a defect it does not have. The keyboard checks are desktop-only
    // for the same reason.
    if (
      input.isMobile &&
      (prior.probe?.kind === "hover" || prior.probe?.kind === "tab" || prior.probe?.source === "unreachable-control")
    ) {
      continue;
    }
    if (kept.has(prior.selector)) continue;
    const step: FlowStep = {
      ...prior,
      order: firstOrder + steps.length,
      status: "OMITIDO",
      skipReason: "absent",
      probeEffect: undefined,
      errorMsg: skipReasonLabel("absent"),
      durationMs: 1,
      // The previous pass measured something this pass did not. Keeping that
      // number would report a defect nobody observed today.
      measurement: {
        viewport: input.viewport,
        overflowPx: 0,
        offenderSelector: null,
        offenderTag: null,
        seriousAxe: 0,
        tapTargetViolations: 0,
      },
    };
    steps.push(step);
    items.push(itemFrom(step, input.viewport));
  }
}

async function runProbe(
  input: {
    page: Page;
    files: ProjectFileRecord[];
    viewport: "desktop" | "mobile";
    deviceWidth: number;
    returnUrl: string;
    restOverflowPx: number;
    restTapTargets: number;
    signals?: () => ProbeSignals;
  },
  probe: PlannedProbe
): Promise<{
  step: FlowStep;
  item: DiscoveryItem;
  clicked: boolean;
  invalidated: boolean;
  /** Findings the probe produced that deserve their own row (etapa 2: covered controls). */
  extras?: Array<{ step: FlowStep; item: DiscoveryItem }>;
}> {
  const started = Date.now();
  if (probe.kind === "hover" && input.viewport === "mobile") {
    const step = omittedStep(probe, input.viewport, "touch", Date.now() - started);
    return { step, item: itemFrom(step, input.viewport), clicked: false, invalidated: false };
  }

  const count = probe.selector === "document" ? 1 : await input.page.locator(probe.selector).count().catch(() => 0);
  if (count === 0) {
    const step = omittedStep(probe, input.viewport, "absent", Date.now() - started);
    return { step, item: itemFrom(step, input.viewport), clicked: false, invalidated: false };
  }

  let matchNote = count > 1 ? `primera de ${count}` : probe.note;
  // The pointer from the step that produced this state may still rest on the
  // element that opens it: the hover would then be a no-op and its overflow
  // would vanish from the report. Measure the transition, not the residue.
  await resetPointer(input.page);
  // A scroll or a click usually reveals a sibling, not a child: the panel that
  // opens lives next to the control that opened it. Only a hover is expected to
  // reveal its own subtree.
  const scope: "self" | "parent" = probe.kind === "hover" ? "self" : "parent";
  const signalsBefore = input.signals?.();
  const before = await input.page.evaluate(readSnap, {
    selector: probe.selector,
    deviceWidth: input.deviceWidth,
    cap: SUBTREE_NODE_CAP,
    scope,
  });

  // A toggle is clicked twice: once to see the state it produces, once to put it
  // back. If it does not come back, the page was left changed and the probe is
  // not safe to keep.
  let toggleBefore: boolean | null = null;
  if (probe.kind === "click") {
    const target = await input.page.evaluate(readClickTarget, probe.selector);
    const decision = target ? classifyClick({ ...target, pageOrigin: originOf(input.returnUrl) }) : { click: false as const, reason: "not-safe" as const };
    if (!decision.click) {
      const step = omittedStep(probe, input.viewport, "not-safe", Date.now() - started);
      return { step, item: itemFrom(step, input.viewport), clicked: false, invalidated: false };
    }
    if (decision.toggle) {
      toggleBefore = await input.page.evaluate(readToggleState, probe.selector).catch(() => null);
      if (toggleBefore === null) {
        const step = omittedStep(probe, input.viewport, "not-safe", Date.now() - started);
        step.errorMsg = "no se pudo leer el estado del control: no se clickea";
        return { step, item: itemFrom(step, input.viewport), clicked: false, invalidated: false };
      }
    }
  }

  try {
    await applyProbe(input.page, probe);
  } catch (error) {
    // The control exists (`count > 0` above): the action could not land. That is
    // not "the selector is absent", and calling it absent made the recheck read
    // a failed probe as a resolved repair.
    const step = omittedStep(probe, input.viewport, "unactionable", Date.now() - started);
    const detail = error instanceof Error ? error.message.split("\n")[0] : String(error);
    step.errorMsg = `${skipReasonLabel("unactionable")} (${detail.slice(0, 120)})`;
    return { step, item: itemFrom(step, input.viewport), clicked: false, invalidated: false };
  }

  let invalidated = false;
  if (probe.kind === "click") {
    const moved = await leftRoute(input.page, input.returnUrl);
    if (moved) {
      invalidated = true;
      try {
        await input.page.goto(input.returnUrl, { waitUntil: "load", timeout: 15000 });
      } catch {
        invalidated = true;
      }
      const step = omittedStep(probe, input.viewport, "navigation", Date.now() - started);
      step.errorMsg = "navegó fuera de la ruta; se volvió y el censo quedó invalidado";
      return { step, item: itemFrom(step, input.viewport), clicked: true, invalidated };
    }
  }

  const after = await input.page.evaluate(readSnap, {
    selector: probe.selector,
    deviceWidth: input.deviceWidth,
    cap: SUBTREE_NODE_CAP,
    scope,
  });
  const delta = offenderFromDelta(before.nodes, after.nodes, input.deviceWidth);
  const changed = probeChanged(before, after);
  const worsened = after.overflowPx > input.restOverflowPx + 1 || after.overflowPx > before.overflowPx + 1;
  const newTap = after.tapTargets > input.restTapTargets;
  // A probe that triggers a console error, an uncaught exception or a 4xx from
  // the app's own origin is a finding: the counters are cumulative, so only the
  // growth during this probe counts.
  const signals = signalDelta(signalsBefore, input.signals?.());
  const signalNote = describeSignals(signals);
  if (signalNote) matchNote = matchNote ? `${matchNote} · ${signalNote}` : signalNote;
  const offender = delta ?? null;
  // The state is still active here: this is the only moment the covered check
  // can ask `elementFromPoint` about the controls the probe just revealed.
  const containers = openedContainers(before.nodes, after.nodes).map((node) => node.selector);
  const coverage = await checkCoverage(input, containers, started);
  const clipped = await checkClippedText(input, containers, started);
  if (coverage.skipped > 0) {
    const note = `${coverage.skipped} control(es) fuera del viewport: no se evaluaron`;
    matchNote = matchNote ? `${matchNote} · ${note}` : note;
  }
  if (toggleBefore !== null) {
    await input.page.locator(probe.selector).first().click({ timeout: 4000 }).catch(() => undefined);
    await input.page.waitForTimeout(SHORT_WAIT_MS);
    const restored = await input.page.evaluate(readToggleState, probe.selector).catch(() => null);
    if (restored !== toggleBefore) {
      const step = omittedStep(probe, input.viewport, "not-safe", Date.now() - started);
      step.errorMsg = "el segundo click no devolvió el valor anterior: el control quedó cambiado";
      return { step, item: itemFrom(step, input.viewport), clicked: true, invalidated };
    }
  }
  const layout = offender ? findLayoutRoot(input.files, offender) : null;
  const finding = Boolean(offender) || worsened || newTap || signals.errors > 0 || signals.failures > 0;
  const step: FlowStep = {
    id: discoveryStepId(probe.kind, probe.selector),
    order: 1,
    action: probe.kind,
    selector: probe.selector,
    selectorStrategy: "css",
    label: probeLabel(probe),
    value: probe.value,
    status: finding ? "ADVERTENCIA" : "OK",
    durationMs: Math.max(1, Date.now() - started),
    origin: "discovered",
    probe: { kind: probe.kind, source: probe.source },
    probeEffect: changed || probe.kind === "scroll" ? "changed" : "none",
    ...(matchNote ? { matchNote } : {}),
    measurement: {
      viewport: input.viewport,
      overflowPx: after.overflowPx,
      offenderSelector: offender?.selector ?? null,
      offenderTag: offender?.tag ?? null,
      seriousAxe: 0,
      tapTargetViolations: after.tapTargets,
    },
  };
  // "Sin efecto" downgrades a geometric finding, but not a probe that triggered
  // errors or 4xx: that probe did have an effect, it just was not geometric.
  if (step.probeEffect === "none" && !signalNote) step.status = "OK";
  const item = itemFrom(step, input.viewport);
  if (layout) {
    item.filePath = layout.filePath;
    item.line = layout.line;
    item.snippet = layout.snippet;
  }
  return { step, item, clicked: probe.kind === "click", invalidated, extras: [...coverage.extras, ...clipped] };
}

interface CoverageResult {
  extras: Array<{ step: FlowStep; item: DiscoveryItem }>;
  skipped: number;
}

/**
 * A control that appeared and cannot be reached is a finding: one row per
 * control, with whatever sits on top as the offender, so the report and the
 * repair agent point at the overlay instead of at the control.
 */
async function checkCoverage(
  input: { page: Page; files: ProjectFileRecord[]; viewport: "desktop" | "mobile" },
  containers: string[],
  started: number
): Promise<CoverageResult> {
  if (containers.length === 0) return { extras: [], skipped: 0 };
  const findings = await input.page
    .evaluate(readRevealedCoverage, { containers: containers.slice(0, 3), cap: COVERAGE_CHECKS_PER_PROBE })
    .catch((): CoverageFinding[] => []);
  const extras: CoverageResult["extras"] = [];
  let skipped = 0;
  for (const finding of findings) {
    if (finding.inViewport && !finding.coveredBy) continue;
    if (!finding.coveredBy) {
      skipped += 1;
      continue;
    }
    const step: FlowStep = {
      id: `${discoveryStepId("focus", finding.selector)}-cover`,
      order: 1,
      action: "inspect",
      selector: finding.selector,
      selectorStrategy: "css",
      label: `Control tapado: ${finding.selector}`,
      value: finding.coveredBy,
      status: "ADVERTENCIA",
      durationMs: Math.max(1, Date.now() - started),
      origin: "discovered",
      probe: { kind: "focus", source: "covered-control" },
      probeEffect: "changed",
      measurement: {
        viewport: input.viewport,
        overflowPx: 0,
        offenderSelector: finding.coveredBy,
        offenderTag: null,
        seriousAxe: 0,
        tapTargetViolations: 0,
      },
    };
    step.errorMsg = `tapado por ${finding.coveredBy}`;
    const item = itemFrom(step, input.viewport);
    const layout = findLayoutRoot(input.files, { selector: finding.coveredBy, tag: "" });
    if (layout) {
      item.filePath = layout.filePath;
      item.line = layout.line;
      item.snippet = layout.snippet;
    }
    extras.push({ step, item });
  }
  return { extras, skipped };
}

const FOCUS_WAIT_MS = 60;

/**
 * Text that does not fit its own box, inside the containers the probe opened.
 * Same timing rule as the covered check: the state has to still be there.
 */
async function checkClippedText(
  input: { page: Page; files: ProjectFileRecord[]; viewport: "desktop" | "mobile" },
  containers: string[],
  started: number
): Promise<Array<{ step: FlowStep; item: DiscoveryItem }>> {
  if (containers.length === 0) return [];
  const findings = await input.page
    .evaluate(readClippedText, { containers: containers.slice(0, 3), cap: COVERAGE_CHECKS_PER_PROBE })
    .catch((): ClippedText[] => []);
  return findings.map((finding) => {
    const step: FlowStep = {
      id: `${discoveryStepId("text", finding.selector)}-clip`,
      order: 1,
      action: "inspect",
      selector: finding.selector,
      selectorStrategy: "css",
      label: `Texto recortado: ${finding.selector}`,
      value: `+${finding.excessPx}px`,
      status: "ADVERTENCIA",
      durationMs: Math.max(1, Date.now() - started),
      origin: "discovered",
      probe: { kind: "text", source: "clipped-text" },
      probeEffect: "changed",
      errorMsg: `el texto no entra en su caja: +${finding.excessPx}px de ancho`,
      measurement: {
        viewport: input.viewport,
        overflowPx: 0,
        offenderSelector: finding.selector,
        offenderTag: null,
        seriousAxe: 0,
        tapTargetViolations: 0,
      },
    };
    const item = itemFrom(step, input.viewport);
    const layout = findLayoutRoot(input.files, { selector: finding.selector, tag: "" });
    if (layout) {
      item.filePath = layout.filePath;
      item.line = layout.line;
      item.snippet = layout.snippet;
    }
    return { step, item };
  });
}

/**
 * Eight presses, one row each, desktop only. The focus is read after every
 * press: at the end only the last one survives, the same reason the hover
 * snapshot is taken while the tooltip is open.
 */
async function runFocusSeries(
  input: { page: Page; viewport: "desktop" | "mobile"; files: ProjectFileRecord[] },
  started: number
): Promise<Array<{ step: FlowStep; item: DiscoveryItem }>> {
  const out: Array<{ step: FlowStep; item: DiscoveryItem }> = [];
  const total = await input.page.evaluate(readFocusableCount).catch(() => 0);
  const unreachable = await input.page.evaluate(readUnreachableControls, 3).catch((): string[] => []);
  if (total === 0 && unreachable.length === 0) {
    // Nothing to walk: saying "the keyboard was fine" would be a claim nobody
    // measured.
    const step: FlowStep = {
      id: "disc-tab-0",
      order: 1,
      action: "inspect",
      selector: "document",
      selectorStrategy: "css",
      label: "Teclado",
      value: "",
      status: "OMITIDO",
      durationMs: Math.max(1, Date.now() - started),
      origin: "discovered",
      probe: { kind: "tab", source: "keyboard-tab" },
      skipReason: "not-applicable",
      errorMsg: skipReasonLabel("not-applicable"),
    };
    return [{ step, item: itemFrom(step, input.viewport) }];
  }
  for (const [index, selector] of unreachable.entries()) {
    const step: FlowStep = {
      id: `disc-unreachable-${index + 1}`,
      order: 1,
      action: "inspect",
      selector,
      selectorStrategy: "css",
      label: `Control inalcanzable: ${selector}`,
      value: "tabindex negativo",
      status: "ADVERTENCIA",
      durationMs: Math.max(1, Date.now() - started),
      origin: "discovered",
      probe: { kind: "focus", source: "unreachable-control" },
      probeEffect: "changed",
      errorMsg: "no se alcanza con Tab: tabindex negativo",
      measurement: {
        viewport: input.viewport,
        overflowPx: 0,
        // The control is not covered by anything: it is simply out of the tab
        // order. Naming itself as the offender read as "tapado por sí mismo".
        offenderSelector: null,
        offenderTag: null,
        seriousAxe: 0,
        tapTargetViolations: 0,
      },
    };
    const item = itemFrom(step, input.viewport);
    const layout = findLayoutRoot(input.files, { selector, tag: "" });
    if (layout) {
      item.filePath = layout.filePath;
      item.line = layout.line;
      item.snippet = layout.snippet;
    }
    out.push({ step, item });
  }
  let previous: string | null = null;
  let repeats = 0;
  for (let index = 1; index <= DISCOVERY_LIMITS.tabs; index += 1) {
    try {
      await input.page.keyboard.press("Tab");
    } catch {
      break;
    }
    await input.page.waitForTimeout(FOCUS_WAIT_MS);
    const focus = await input.page
      .evaluate(readFocus)
      .catch(() => ({ selector: "body", tag: "body", isBody: true }));
    // `body` is where the cycle normally ends, and where the Next dev overlay
    // drops the focus: it is the end of the walk, not a defect.
    if (focus.isBody) break;
    repeats = focus.selector === previous ? repeats + 1 : 0;
    const base: FlowStep = {
      id: `disc-tab-${index}`,
      order: 1,
      action: "inspect",
      selector: focus.selector,
      selectorStrategy: "css",
      label: `Tab ${index}`,
      value: focusFindingLabel(focus.selector),
      status: "OK",
      durationMs: Math.max(1, Date.now() - started),
      origin: "discovered",
      probe: { kind: "tab", source: "keyboard-tab" },
      probeEffect: focus.selector === previous ? "none" : "changed",
      measurement: {
        viewport: input.viewport,
        overflowPx: 0,
        offenderSelector: null,
        offenderTag: null,
        seriousAxe: 0,
        tapTargetViolations: 0,
      },
    };
    out.push({ step: base, item: itemFrom(base, input.viewport) });
    previous = focus.selector;
    // Two presses that leave the focus where it was mean the cycle closed:
    // inventing six more identical rows would only inflate the count.
    if (repeats >= 2) {
      const cut: FlowStep = {
        ...base,
        id: `disc-tab-${index + 1}`,
        label: `Tab ${index + 1}`,
        status: "OMITIDO",
        skipReason: "repeat",
        errorMsg: skipReasonLabel("repeat"),
        probeEffect: "none",
      };
      out.push({ step: cut, item: itemFrom(cut, input.viewport) });
      break;
    }
  }
  return out;
}

function probeChanged(before: GeometrySnap, after: GeometrySnap): boolean {
  if (Math.abs(after.scrollWidth - before.scrollWidth) > 1) return true;
  const prior = new Map(before.nodes.map((node) => [node.selector, node]));
  return after.nodes.some((node) => {
    const previous = prior.get(node.selector);
    if (!previous) return node.display !== "none" && node.width > 1;
    return (
      previous.display !== node.display ||
      Math.abs(previous.width - node.width) > 1 ||
      // A closed <details> keeps its children's width: only height moves.
      Math.abs((previous.height ?? 0) - (node.height ?? 0)) > 8
    );
  });
}

/**
 * Parks the pointer where no element can be hovered, so the next measurement
 * sees the page at rest instead of the leftovers of the previous step.
 */
async function resetPointer(page: Page): Promise<void> {
  await page.mouse.move(1, 1).catch(() => undefined);
  await page.waitForTimeout(60);
}

async function applyProbe(page: Page, probe: PlannedProbe): Promise<void> {
  if (probe.kind === "hover") {
    await page.locator(probe.selector).first().hover({ timeout: 4000 });
  } else if (probe.kind === "scroll") {
    if (probe.selector === "document") {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    } else {
      await page.locator(probe.selector).first().evaluate((node) => {
        (node as HTMLElement).scrollTop = (node as HTMLElement).scrollHeight;
      });
    }
  } else {
    await page.locator(probe.selector).first().click({ timeout: 4000 });
  }
  const animated = await page
    .evaluate((selector) => {
      const root = selector === "document" ? document.body : document.querySelector(selector);
      if (!root) return false;
      const nodes = [root, ...root.querySelectorAll("*")].slice(0, 40);
      return nodes.some((node) => {
        const style = getComputedStyle(node);
        return (style.transitionDuration !== "0s" && style.transitionDuration !== "0ms") || style.animationName !== "none";
      });
    }, probe.selector)
    .catch(() => false);
  await page.waitForTimeout(animated ? ANIMATED_WAIT_MS : SHORT_WAIT_MS);
}

export async function replayProbe(page: Page, probe: ProbeReplay): Promise<void> {
  await applyProbe(page, {
    kind: probe.kind,
    source: probe.kind === "hover" ? "css-hover" : "scroll-container",
    selector: probe.selector,
    value: probe.value,
    dropFirst: false,
  });
}

async function replay(page: Page, probe: ProbeReplay): Promise<void> {
  await replayProbe(page, probe);
}

function omittedStep(probe: PlannedProbe, viewport: "desktop" | "mobile", reason: SkipReason, durationMs: number): FlowStep {
  return {
    id: discoveryStepId(probe.kind, probe.selector),
    order: 1,
    action: probe.kind,
    selector: probe.selector,
    selectorStrategy: "css",
    label: probeLabel(probe),
    value: probe.value,
    status: "OMITIDO",
    durationMs: Math.max(1, durationMs),
    errorMsg: skipReasonLabel(reason),
    origin: "discovered",
    probe: { kind: probe.kind, source: probe.source },
    skipReason: reason,
    ...(probe.note ? { matchNote: probe.note } : {}),
    measurement: {
      viewport,
      overflowPx: 0,
      offenderSelector: null,
      offenderTag: null,
      seriousAxe: 0,
      tapTargetViolations: 0,
    },
  };
}

function probeLabel(probe: PlannedProbe): string {
  if (probe.kind === "hover") return `Hover descubierto ${probe.selector}`;
  if (probe.source === "document-scroll") return "Scroll de documento descubierto";
  if (probe.kind === "scroll") return `Scroll descubierto ${probe.selector}`;
  return `Click descubierto ${probe.selector}`;
}

function itemFrom(step: FlowStep, viewport: "desktop" | "mobile"): DiscoveryItem {
  const outcome = discoveryOutcome(step);
  return {
    selector: step.selector,
    stepId: step.id,
    kind: step.probe?.kind ?? "hover",
    source: step.probe?.source ?? "css-hover",
    viewport,
    outcome,
    finding: step.status === "ADVERTENCIA" || step.status === "FALLIDO",
    ...(step.matchNote ? { note: step.matchNote } : {}),
    offenderSelector: step.measurement?.offenderSelector ?? null,
  };
}

function summarize(items: DiscoveryItem[], budgetExhausted: boolean): DiscoveryReport {
  return {
    tested: items.filter((item) => item.outcome === "tested").length,
    noEffect: items.filter((item) => item.outcome === "no-effect").length,
    cut: items.filter((item) => item.outcome === "budget").length,
    budgetExhausted,
    remaining: items.filter((item) => item.outcome === "budget").length,
    items,
  };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

async function leftRoute(page: Page, returnUrl: string): Promise<boolean> {
  try {
    const current = new URL(page.url());
    const expected = new URL(returnUrl);
    return current.origin !== expected.origin || current.pathname !== expected.pathname;
  } catch {
    return false;
  }
}

function describeInteraction(element: Element): string {
  const testId = element.getAttribute("data-testid");
  if (testId) return `[data-testid="${testId}"]`;
  if (element.id) return `#${element.id}`;
  const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
  if (className) return `.${className}`;
  return element.tagName.toLowerCase();
}

export function readCensus(args: { viewportHeight: number; cap: number }): Census {
  const boxes: Census["boxes"] = [];
  const disclosures: string[] = [];
  const buttons: string[] = [];
  const seen = new Set<string>();
  for (const element of Array.from(document.querySelectorAll("*")).slice(0, 2000)) {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const selector = describeInteraction(element);
    // A toggle is a click probe too: the policy allows it because the runtime
    // clicks twice and keeps it only when the value comes back.
    const type = (element.getAttribute("type") ?? "").toLowerCase();
    const role = (element.getAttribute("role") ?? "").toLowerCase();
    const toggle =
      (element.tagName === "INPUT" && (type === "checkbox" || type === "radio")) ||
      role === "switch" ||
      role === "checkbox";
    if ((element.tagName === "BUTTON" || role === "button" || toggle) && !seen.has(`b:${selector}`)) {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && !element.hasAttribute("disabled")) {
        seen.add(`b:${selector}`);
        buttons.push(selector);
      }
    }
    if (
      element.tagName === "SUMMARY" ||
      element.hasAttribute("aria-expanded") ||
      element.hasAttribute("aria-haspopup") ||
      element.hasAttribute("popovertarget")
    ) {
      disclosures.push(selector);
    }
    const overflow = style.overflowY;
    if (
      (overflow === "auto" || overflow === "scroll") &&
      element.scrollHeight > element.clientHeight + 8 &&
      boxes.length < args.cap
    ) {
      boxes.push({ selector, excess: element.scrollHeight - element.clientHeight });
    }
  }
  const documentScroll = document.documentElement.scrollHeight > args.viewportHeight + 8;
  return { boxes, documentScroll, disclosures, buttons };
}

export function excludeDescendants(args: { buttons: string[]; ancestors: string[]; taken?: string[] }): string[] {
  const taken = args.taken ?? [];
  return args.buttons.filter((selector) => {
    const element = document.querySelector(selector);
    if (!element) return false;
    // The flow already clicks this control (write(a) its selector may be a
    // prefix like [data-testid^="cart-remove-"]). A second action on the same
    // control is not a probe.
    const alreadyTaken = taken.some((known) => {
      try {
        return element.matches(known);
      } catch {
        return false;
      }
    });
    if (alreadyTaken) return false;
    return !args.ancestors.some((ancestor) => {
      try {
        return Boolean(element.closest(ancestor));
      } catch {
        return false;
      }
    });
  });
}

/** Where the Tab series left the focus, in the same vocabulary as the steps. */
export function readFocus(): { selector: string; tag: string; isBody: boolean } {
  // Self-contained on purpose: see readSnap.
  const describe = (element: Element) => {
    const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
    if (className) return { selector: `.${className}`, tag: element.tagName.toLowerCase() };
    if (element.id) return { selector: `#${element.id}`, tag: element.tagName.toLowerCase() };
    const testId = element.getAttribute("data-testid");
    if (testId) return { selector: `[data-testid="${testId}"]`, tag: element.tagName.toLowerCase() };
    return { selector: element.tagName.toLowerCase(), tag: element.tagName.toLowerCase() };
  };
  const element = document.activeElement as HTMLElement | null;
  if (!element || element === document.body) return { selector: "body", tag: "body", isBody: true };
  const described = describe(element);
  return { selector: described.selector, tag: described.tag, isBody: false };
}

/**
 * How many controls the keyboard can reach. Without it, a Tab that lands on
 * `body` cannot be told apart from a page whose cycle simply ended: the first
 * is a defect, the second is normal, and flagging both would mark healthy apps.
 */
export function readFocusableCount(): number {
  const selector =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"]):not([disabled])';
  return Array.from(document.querySelectorAll(selector)).filter((element) => {
    const rect = (element as HTMLElement).getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  }).length;
}

export function readClickTarget(selector: string): ClickTarget | null {
  const found = document.querySelector(selector);
  if (!found) return null;
  const element = (found.closest("button, a, summary, input, [role=button]") as HTMLElement | null) ?? (found as HTMLElement);
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return {
    tag: element.tagName.toLowerCase(),
    type: element.getAttribute("type"),
    inForm: Boolean(element.closest("form")),
    accessibleName: element.getAttribute("aria-label") || element.textContent || element.getAttribute("title") || "",
    id: element.id,
    testId: element.getAttribute("data-testid"),
    href: element.getAttribute("href"),
    target: element.getAttribute("target"),
    formaction: element.getAttribute("formaction"),
    role: element.getAttribute("role"),
    ariaExpanded: element.getAttribute("aria-expanded"),
    ariaHaspopup: element.getAttribute("aria-haspopup"),
    popoverTarget: element.getAttribute("popovertarget"),
    disabled: element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true",
    hidden: style.display === "none" || style.visibility === "hidden" || rect.width === 0 || rect.height === 0,
  };
}
