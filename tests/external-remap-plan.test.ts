import { test } from "node:test";
import assert from "node:assert/strict";

import { planProbes } from "../src/lib/discovery/plan.ts";

const baseInput = {
  hovers: [{ selector: ".tip", source: "css-hover" as const, order: 0 }],
  hoverTotal: 1,
  scrollBoxes: [{ selector: "#box", excess: 120 }],
  documentScroll: true,
  disclosures: ["#details"],
  residualButtons: ["#more"],
  priorSelectors: [],
  alreadyClicked: [],
  isMobile: false,
};

test("la política con clicks sigue planeando hover, scroll y clicks", () => {
  const planned = planProbes(baseInput);
  assert.ok(planned.some((probe) => probe.kind === "hover"));
  assert.ok(planned.some((probe) => probe.kind === "scroll"));
  assert.equal(planned.filter((probe) => probe.kind === "click").length, 2);
});

test("probes sin click conserva hover y scroll pero descarta todo click", () => {
  const planned = planProbes({ ...baseInput, allowClicks: false });
  assert.equal(planned.some((probe) => probe.kind === "click"), false);
  assert.ok(planned.some((probe) => probe.kind === "hover"));
  assert.ok(planned.some((probe) => probe.kind === "scroll"));
});
