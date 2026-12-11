/**
 * Page functions: everything that runs inside the browser through
 * `page.evaluate`.
 *
 * This module has no runtime imports on purpose, for two reasons:
 *
 * 1. Playwright serializes only the function it receives. A helper that lives at
 *    module scope gets renamed by the minifier and becomes undefined in the page,
 *    so it throws `ReferenceError: v is not defined` — and only in a production
 *    build, which is the worst place to find out. Each function carries its own
 *    helpers.
 * 2. With no runtime imports it can be loaded by `node --test` (which does not
 *    resolve the `@/` alias), so the probes can be exercised against a real page
 *    without starting the app.
 */

import type { NodeSnap } from "@/lib/discovery/delta";

export interface GeometrySnap {
  overflowPx: number;
  scrollWidth: number;
  tapTargets: number;
  nodes: NodeSnap[];
}

export function readSnap(args: { selector: string; deviceWidth: number; cap: number; scope?: "self" | "parent" }): GeometrySnap {
  // A stored selector can be invalid (a Tailwind class captured before escaping
  // existed): an unreadable selector is an empty snap, not a dead run.
  let found: Element | null = null;
  try {
    found = args.selector === "document" ? document.body : document.querySelector(args.selector);
  } catch {
    found = null;
  }
  // A scroll inside a container usually reveals a sibling, not a child: the
  // panel that overflows lives next to the scroller. Snapshoting only the
  // scroller would leave the offender without an owner.
  const root =
    args.scope === "parent" && found && args.selector !== "document" && found.parentElement
      ? found.parentElement
      : found;
  const attr = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const describe = (element: Element) => {
    const tag = element.tagName.toLowerCase();
    const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
    // `CSS.escape` is what makes a Tailwind utility usable: `.sm:px-4` is not a
    // valid selector until the colon is escaped.
    if (className) return { selector: `.${CSS.escape(className)}`, tag };
    if (element.id) return { selector: `#${CSS.escape(element.id)}`, tag };
    const testId = element.getAttribute("data-testid");
    if (testId) return { selector: `[data-testid="${attr(testId)}"]`, tag };
    return { selector: tag, tag };
  };
  const interactive = (element: Element) => {
    const tag = element.tagName.toLowerCase();
    if (tag === "button" || tag === "a" || tag === "input" || tag === "select" || tag === "textarea" || tag === "summary") {
      return true;
    }
    const role = (element.getAttribute("role") ?? "").toLowerCase();
    return role === "button" || role === "link" || role === "checkbox" || role === "tab" || role === "switch";
  };
  const nodes: NodeSnap[] = [];
  const occurrences = new Map<string, number>();
  const push = (element: Element) => {
    if (nodes.length >= args.cap) return;
    const described = describe(element);
    // Two `.card` nodes share the selector; the ordinal is what tells them apart.
    const index = occurrences.get(described.selector) ?? 0;
    occurrences.set(described.selector, index + 1);
    const style = getComputedStyle(element);
    const rect = (element as HTMLElement).getBoundingClientRect();
    const width = Math.round(Math.max(element.scrollWidth, rect.width));
    nodes.push({
      selector: described.selector,
      index,
      tag: described.tag,
      display: style.display,
      width,
      height: Math.round(rect.height),
      interactive: interactive(element),
      centerX: Math.round(rect.left + rect.width / 2),
      centerY: Math.round(rect.top + rect.height / 2),
    });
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
  // A reveal can live outside the measured subtree: a portal in the body (Radix,
  // Headless UI) or a sibling in the same section. Closed it is `display:none`
  // and the hidden pass catches it; open it is in neither set, so the snapshot
  // lost it and the probe looked inert. Count the visible elements outside the
  // root that look like an overlay, bounded by the same cap: whatever the probe
  // opened shows up, and what was already open stays stable between snapshots.
  if (nodes.length < args.cap) {
    for (const element of Array.from(document.body.querySelectorAll("*"))) {
      if (nodes.length >= args.cap) break;
      if (root && root.contains(element)) continue;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const role = (element.getAttribute("role") ?? "").toLowerCase();
      const overlay =
        style.position === "fixed" ||
        style.position === "absolute" ||
        role === "tooltip" ||
        role === "dialog" ||
        role === "menu" ||
        element.hasAttribute("popover");
      if (!overlay) continue;
      push(element);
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

export interface CoverageFinding {
  selector: string;
  /** Null means the control could not be evaluated (off-viewport or gone). */
  coveredBy: string | null;
  inViewport: boolean;
}

/**
 * `elementFromPoint` at the centre of every interactive control inside a
 * container the probe just opened. Runs while that state is active: after the
 * next probe the control is gone and the answer would be about a different
 * page. Reachable controls produce no finding — a row per control would bury
 * the real defects.
 */
export function readRevealedCoverage(args: { containers: string[]; cap: number }): CoverageFinding[] {
  const attr = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const describe = (element: Element) => {
    const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
    if (className) return `.${CSS.escape(className)}`;
    if (element.id) return `#${CSS.escape(element.id)}`;
    const testId = element.getAttribute("data-testid");
    if (testId) return `[data-testid="${attr(testId)}"]`;
    return element.tagName.toLowerCase();
  };
  const controls =
    "button, a, input, select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=switch]";
  const findings: CoverageFinding[] = [];
  const seen = new Set<string>();
  for (const container of args.containers) {
    let root: Element | null = null;
    try {
      root = document.querySelector(container);
    } catch {
      root = null;
    }
    if (!root) continue;
    for (const element of Array.from(root.querySelectorAll(controls))) {
      if (findings.length >= args.cap) return findings;
      const selector = describe(element);
      if (seen.has(selector)) continue;
      seen.add(selector);
      const rect = (element as HTMLElement).getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) {
        findings.push({ selector, coveredBy: null, inViewport: false });
        continue;
      }
      const hit = document.elementFromPoint(x, y);
      // A descendant means the point lands inside the control: reachable. An
      // ancestor or a stranger means something sits on top of it.
      if (!hit || hit === element || element.contains(hit)) continue;
      findings.push({ selector, coveredBy: describe(hit), inViewport: true });
    }
  }
  return findings;
}

/** Clipped text inside a container the probe just opened. */
export interface ClippedText {
  selector: string;
  excessPx: number;
}

/**
 * Text that does not fit its own box: `scrollWidth` beyond `clientWidth` on a
 * node that renders text itself.
 *
 * Designed truncation is not a defect, so an `overflow-x` of auto or scroll is
 * skipped (that is a scroll region, and its own probe covers it), and so is a node
 * with no direct text. Like the covered check it only looks inside the containers
 * the probe opened: pre-existing truncation was not caused by this probe.
 */
export function readClippedText(args: { containers: string[]; cap: number }): ClippedText[] {
  const attr = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const describe = (element: Element) => {
    const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
    if (className) return `.${CSS.escape(className)}`;
    if (element.id) return `#${CSS.escape(element.id)}`;
    const testId = element.getAttribute("data-testid");
    if (testId) return `[data-testid="${attr(testId)}"]`;
    return element.tagName.toLowerCase();
  };
  const findings: ClippedText[] = [];
  const seen = new Set<string>();
  for (const container of args.containers) {
    let root: Element | null = null;
    try {
      root = document.querySelector(container);
    } catch {
      root = null;
    }
    if (!root) continue;
    for (const element of Array.from(root.querySelectorAll("*"))) {
      if (findings.length >= args.cap) return findings;
      const rendersText = Array.from(element.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length > 0
      );
      if (!rendersText) continue;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (style.overflowX === "auto" || style.overflowX === "scroll") continue;
      // An ellipsis is truncation that announces itself: the user sees the text
      // was cut. Demanding the agent undo a legitimate design is not a finding.
      if (style.textOverflow === "ellipsis" && (style.overflowX === "hidden" || style.overflowX === "clip")) {
        continue;
      }
      const excess = element.scrollWidth - element.clientWidth;
      if (excess <= 1) continue;
      const rect = (element as HTMLElement).getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const selector = describe(element);
      if (seen.has(selector)) continue;
      seen.add(selector);
      findings.push({ selector, excessPx: excess });
    }
  }
  return findings;
}

/** Checked state of a toggle, or null when the control does not expose one. */
export function readToggleState(selector: string): boolean | null {
  const element = document.querySelector(selector) as HTMLElement | null;
  if (!element) return null;
  const input = element.closest("input") as HTMLInputElement | null;
  if (input && (input.type === "checkbox" || input.type === "radio")) return input.checked;
  const aria = element.getAttribute("aria-checked");
  if (aria) return aria === "true";
  return null;
}

/**
 * Visible controls the keyboard can never reach because their `tabindex` is
 * negative. Deterministic, unlike inferring a defect from where the Tab walk
 * ended: a focus that lands on `body` is the normal end of the cycle.
 */
export function readUnreachableControls(cap: number): string[] {
  const controls =
    "button, a[href], input, select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=switch]";
  const out: string[] = [];
  const seen = new Set<string>();
  for (const element of Array.from(document.querySelectorAll(controls))) {
    if (out.length >= cap) break;
    // The Next dev overlay is tooling, not the page under test.
    if (element.closest("nextjs-portal")) continue;
    if ((element as HTMLElement).tabIndex >= 0) continue;
    if ((element as HTMLElement).hasAttribute("disabled")) continue;
    if (element.getAttribute("aria-hidden") === "true") continue;
    const rect = (element as HTMLElement).getBoundingClientRect();
    const style = getComputedStyle(element);
    if (rect.width === 0 || rect.height === 0) continue;
    if (style.display === "none" || style.visibility === "hidden") continue;
    const testId = element.getAttribute("data-testid");
    const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0];
    const selector = testId
      ? `[data-testid="${testId.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"]`
      : element.id
        ? `#${CSS.escape(element.id)}`
        : className
          ? `.${CSS.escape(className)}`
          : element.tagName.toLowerCase();
    if (seen.has(selector)) continue;
    seen.add(selector);
    out.push(selector);
  }
  return out;
}

export interface Census {
  boxes: Array<{ selector: string; excess: number }>;
  documentScroll: boolean;
  disclosures: string[];
  buttons: string[];
}

/**
 * The interaction census: scrollable boxes, disclosures and clickable controls,
 * measured once after the page loads. It runs through `page.evaluate`, so it
 * carries its own helper (see the module header): a module-level one only works
 * while the minifier inlines it.
 */
export function readCensus(args: { viewportHeight: number; cap: number }): Census {
  const attr = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const describe = (element: Element): string => {
    const testId = element.getAttribute("data-testid");
    if (testId) return `[data-testid="${attr(testId)}"]`;
    if (element.id) return `#${CSS.escape(element.id)}`;
    const className = (element.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
    // `.sm:px-4` and `.w-[10px]` are valid classes and invalid selectors until
    // they are escaped. The census is where those selectors are born.
    if (className) return `.${CSS.escape(className)}`;
    return element.tagName.toLowerCase();
  };
  const boxes: Census["boxes"] = [];
  const disclosures: string[] = [];
  const buttons: string[] = [];
  const seen = new Set<string>();
  for (const element of Array.from(document.querySelectorAll("*")).slice(0, 2000)) {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const selector = describe(element);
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
