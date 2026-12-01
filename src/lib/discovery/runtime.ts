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
import { offenderFromDelta, SUBTREE_NODE_CAP, type NodeSnap } from "@/lib/discovery/delta";
import { skipReasonLabel } from "@/lib/discovery/labels";
import {
  DISCOVERY_LIMITS,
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

interface GeometrySnap {
  overflowPx: number;
  scrollWidth: number;
  tapTargets: number;
  nodes: NodeSnap[];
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
      break;
    }
  }

  for (const probe of cut) {
    const step = omittedStep(probe, input.viewport, "budget", Date.now() - started);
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
    // selector a defect it does not have.
    if (input.isMobile && prior.probe?.kind === "hover") continue;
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
  },
  probe: PlannedProbe
): Promise<{ step: FlowStep; item: DiscoveryItem; clicked: boolean; invalidated: boolean }> {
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

  const matchNote = count > 1 ? `primera de ${count}` : probe.note;
  // The pointer from the step that produced this state may still rest on the
  // element that opens it: the hover would then be a no-op and its overflow
  // would vanish from the report. Measure the transition, not the residue.
  await resetPointer(input.page);
  const scope: "self" | "parent" = probe.kind === "scroll" ? "parent" : "self";
  const before = await input.page.evaluate(readSnap, {
    selector: probe.selector,
    deviceWidth: input.deviceWidth,
    cap: SUBTREE_NODE_CAP,
    scope,
  });

  if (probe.kind === "click") {
    const target = await input.page.evaluate(readClickTarget, probe.selector);
    const decision = target ? classifyClick({ ...target, pageOrigin: originOf(input.returnUrl) }) : { click: false as const, reason: "not-safe" as const };
    if (!decision.click) {
      const step = omittedStep(probe, input.viewport, "not-safe", Date.now() - started);
      return { step, item: itemFrom(step, input.viewport), clicked: false, invalidated: false };
    }
  }

  try {
    await applyProbe(input.page, probe);
  } catch {
    const step = omittedStep(probe, input.viewport, "absent", Date.now() - started);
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
      const step = omittedStep(probe, input.viewport, "not-safe", Date.now() - started);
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
  const offender = delta ?? null;
  const layout = offender ? findLayoutRoot(input.files, offender) : null;
  const finding = Boolean(offender) || worsened || newTap;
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
  if (step.probeEffect === "none") step.status = "OK";
  const item = itemFrom(step, input.viewport);
  if (layout) {
    item.filePath = layout.filePath;
    item.line = layout.line;
    item.snippet = layout.snippet;
  }
  return { step, item, clicked: probe.kind === "click", invalidated };
}

function probeChanged(before: GeometrySnap, after: GeometrySnap): boolean {
  if (Math.abs(after.scrollWidth - before.scrollWidth) > 1) return true;
  const prior = new Map(before.nodes.map((node) => [node.selector, node]));
  return after.nodes.some((node) => {
    const previous = prior.get(node.selector);
    if (!previous) return node.display !== "none" && node.width > 1;
    return previous.display !== node.display || Math.abs(previous.width - node.width) > 1;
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
  const outcome =
    step.skipReason === "budget"
      ? "budget"
      : step.skipReason === "absent"
        ? "absent"
        : step.skipReason === "not-safe"
          ? "not-safe"
          : step.skipReason === "touch"
            ? "touch"
            : step.probeEffect === "none"
              ? "no-effect"
              : "tested";
  return {
    selector: step.selector,
    kind: step.probe?.kind ?? "hover",
    source: step.probe?.source ?? "css-hover",
    viewport,
    outcome,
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

function describeAttribution(element: Element): { selector: string; tag: string } {
  const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
  if (className) return { selector: `.${className}`, tag: element.tagName.toLowerCase() };
  if (element.id) return { selector: `#${element.id}`, tag: element.tagName.toLowerCase() };
  const testId = element.getAttribute("data-testid");
  if (testId) return { selector: `[data-testid="${testId}"]`, tag: element.tagName.toLowerCase() };
  return { selector: element.tagName.toLowerCase(), tag: element.tagName.toLowerCase() };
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
    if ((element.tagName === "BUTTON" || element.getAttribute("role") === "button") && !seen.has(`b:${selector}`)) {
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

export function readSnap(args: { selector: string; deviceWidth: number; cap: number; scope?: "self" | "parent" }): GeometrySnap {
  const found = args.selector === "document" ? document.body : document.querySelector(args.selector);
  // A scroll inside a container usually reveals a sibling, not a child: the
  // panel that overflows lives next to the scroller. Snapshoting only the
  // scroller would leave the offender without an owner.
  const root =
    args.scope === "parent" && found && args.selector !== "document" && found.parentElement
      ? found.parentElement
      : found;
  const nodes: NodeSnap[] = [];
  const push = (element: Element) => {
    if (nodes.length >= args.cap) return;
    const described = describeAttribution(element);
    const style = getComputedStyle(element);
    const width = Math.round(Math.max(element.scrollWidth, (element as HTMLElement).getBoundingClientRect().width));
    nodes.push({ selector: described.selector, tag: described.tag, display: style.display, width });
  };
  if (root) {
    push(root);
    for (const child of Array.from(root.querySelectorAll("*"))) push(child);
  }
  if (nodes.length < args.cap) {
    for (const element of Array.from(document.body.querySelectorAll("*"))) {
      if (nodes.length >= args.cap) break;
      const style = getComputedStyle(element);
      const width = (element as HTMLElement).getBoundingClientRect().width;
      if (style.display === "none" || width <= 1) push(element);
    }
  }
  let tapTargets = 0;
  for (const element of Array.from(document.querySelectorAll("button, a, input, select, textarea, [role=button]"))) {
    if (element.tagName === "A" && getComputedStyle(element).display === "inline") continue;
    const rect = (element as HTMLElement).getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (rect.width < 24 || rect.height < 24) tapTargets += 1;
  }
  return {
    overflowPx: Math.max(0, document.documentElement.scrollWidth - args.deviceWidth),
    scrollWidth: document.documentElement.scrollWidth,
    tapTargets,
    nodes,
  };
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
