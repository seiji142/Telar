import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { classifyClick, classifySourceClick, hasDestructiveLexicon } from "../src/lib/discovery/click-policy.ts";
import { offenderFromDelta } from "../src/lib/discovery/delta.ts";
import { cutPlanForClock, planProbes } from "../src/lib/discovery/plan.ts";
import { hoverBudgetLabel, hoverSubject, rankHoverCandidates, selectHoverCandidates } from "../src/lib/discovery/ranker.ts";
import { findLayoutRoot } from "../src/lib/layout-diagnosis.ts";

const fixtureCss = readFileSync(path.join("tests", "fixtures", "interacciones", "style.css"), "utf8");

test("un botón sin type dentro de un form no se clickea", () => {
  const decision = classifyClick({
    tag: "button",
    type: null,
    inForm: true,
    accessibleName: "Guardar",
  });
  assert.equal(decision.click, false);
  if (!decision.click) assert.equal(decision.reason, "not-safe");
});

test("type=button explícito sí se puede clickear, afuera o adentro de un form", () => {
  assert.equal(classifyClick({ tag: "button", type: "button", inForm: false, accessibleName: "Info" }).click, true);
  assert.equal(classifyClick({ tag: "button", type: "button", inForm: true, accessibleName: "Info" }).click, true);
});

test("el léxico es un filtro con límite de palabra, no un permiso", () => {
  assert.equal(hasDestructiveLexicon("Enviar pedido"), true);
  assert.equal(hasDestructiveLexicon("payload"), false);
  assert.equal(hasDestructiveLexicon("dropdown"), false);
  assert.equal(
    classifyClick({ tag: "button", type: "button", inForm: false, accessibleName: "Eliminar" }).click,
    false
  );
  assert.equal(classifyClick({ tag: "summary", accessibleName: "Detalle", inForm: false }).click, true);
  assert.equal(
    classifyClick({ tag: "div", role: "button", inForm: false, accessibleName: "algo" }).click,
    false
  );
});

test("el mapeador rechaza el botón sin type que ve en el fuente", () => {
  const source = `<form><button id="send" data-testid="unsafe-submit">Enviar</button></form>`;
  const decision = classifySourceClick('[data-testid="unsafe-submit"]', [source]);
  assert.equal(decision.click, false);
});

test("el ranker se queda con el sujeto de :hover y descarta el tag pelado", () => {
  assert.equal(hoverSubject(".row:hover .tooltip"), ".row");
  assert.equal(hoverSubject("button:hover"), null);
  const ranked = rankHoverCandidates([{ filePath: "style.css", language: "css", content: fixtureCss }]);
  assert.deepEqual(
    ranked.candidates.map((candidate) => candidate.selector),
    [".row"]
  );
});

test("veinte hovers se truncan a tres, en orden de documento", () => {
  const rules = Array.from({ length: 20 }, (_, index) => `.h${index}:hover { color: red; }`).join("\n");
  const ranked = rankHoverCandidates([{ filePath: "a.css", language: "css", content: rules }]);
  const selected = selectHoverCandidates(ranked);
  assert.equal(ranked.total, 20);
  assert.deepEqual(
    selected.map((candidate) => candidate.selector),
    [".h0", ".h1", ".h2"]
  );
  assert.equal(hoverBudgetLabel(selected.length, ranked.total), "3 de 20");
});

test("el offender es el nodo que apareció, no main", () => {
  const before = [
    { selector: "main", tag: "main", display: "block", width: 1280 },
    { selector: ".tooltip", tag: "span", display: "none", width: 0 },
  ];
  const after = [
    { selector: "main", tag: "main", display: "block", width: 1400 },
    { selector: ".tooltip", tag: "span", display: "block", width: 1400 },
  ];
  assert.deepEqual(offenderFromDelta(before, after, 1280), { selector: ".tooltip", tag: "span" });
});

test("si el reloj ya se gastó, se corta el scroll de documento antes que un hover", () => {
  const plan = planProbes({
    hovers: [{ selector: ".row", source: "css-hover", order: 0 }],
    hoverTotal: 1,
    scrollBoxes: [],
    documentScroll: true,
    disclosures: [],
    residualButtons: [],
    priorSelectors: [],
    isMobile: false,
  });
  const cut = cutPlanForClock(plan, 0);
  assert.equal(cut.cut.some((probe) => probe.source === "document-scroll"), true);
  assert.equal(cut.keep.some((probe) => probe.kind === "hover"), true);
});

test("un botón que el flujo ya clickea no se clickea otra vez", () => {
  const plan = planProbes({
    hovers: [],
    hoverTotal: 0,
    scrollBoxes: [],
    documentScroll: false,
    disclosures: [],
    residualButtons: ['[data-testid="coupon-apply-btn"]', '[data-testid="login-submit"]'],
    priorSelectors: [],
    alreadyClicked: ['[data-testid="coupon-apply-btn"]'],
    isMobile: false,
  });
  assert.deepEqual(
    plan.map((probe) => probe.selector),
    ['[data-testid="login-submit"]']
  );
});

test("la regla señalada es la del nodo que desbordó, no la primera del archivo", () => {
  const files = [{ filePath: "style.css", language: "css", content: fixtureCss }];

  const tooltip = findLayoutRoot(files, { selector: ".tooltip", tag: "span" });
  assert.equal(tooltip?.filePath, "style.css");
  assert.match(tooltip?.snippet ?? "", /^\.tooltip\s*\{/);

  const late = findLayoutRoot(files, { selector: ".late", tag: "section" });
  assert.match(late?.snippet ?? "", /^\.late\s*\{/);

  // An empty needle used to match the first rule in the file (`.link`), which
  // sent the report to a rule with nothing to do with the overflow.
  assert.equal(findLayoutRoot(files, { selector: "", tag: "" }), null);
});

test("el módulo de descubrimiento no importa al cliente de Groq", () => {
  const directory = path.join("src", "lib", "discovery");
  const files = readdirSync(directory).filter((name) => name.endsWith(".ts"));
  assert.ok(files.length >= 4);
  for (const name of files) {
    const source = readFileSync(path.join(directory, name), "utf8");
    const imports = source.match(/^\s*import[\s\S]*?from\s+["'][^"']+["']|import\(\s*["'][^"']+["']\s*\)/gm) ?? [];
    const forbidden = imports.filter((line) => /groq|openai|repair-agent|advisor-agent/i.test(line));
    assert.deepEqual(forbidden, [], name);
  }
});
