import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  classifyClick,
  classifySourceClick,
  hasDestructiveLexicon,
  type ClickTarget,
} from "../src/lib/discovery/click-policy.ts";
import { offenderFromDelta, openedContainers } from "../src/lib/discovery/delta.ts";
import { focusFindingLabel, skipReasonLabel } from "../src/lib/discovery/labels.ts";
import {
  budgetExhaustedFrom,
  DISCOVERY_LIMITS,
  discoveryOutcome,
  PROBE_ACTION_TIMEOUT_MS,
  planProbes,
  probeTimeoutMs,
} from "../src/lib/discovery/plan.ts";
import { hoverBudgetLabel, hoverSubject, rankHoverCandidates, selectHoverCandidates } from "../src/lib/discovery/ranker.ts";
import { findLayoutRoot } from "../src/lib/layout-diagnosis.ts";

const fixtureCss = readFileSync(path.join("tests", "fixtures", "interacciones", "style.css"), "utf8");

test("un botón sin type dentro de un form no se clickea", () => {  const decision = classifyClick({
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

test("el léxico ve camelCase y separadores: deleteAccount no es un botón seguro", () => {
  // Identificadores y etiquetas que un app real usa para borrar o pagar. Ninguno
  // lleva el separador que la comparación por palabra exigía, así que el click
  // pasaba como seguro (hallazgo P1-2 de la auditoría del 2026-12-10).
  for (const value of [
    "deleteAccount",
    "removeItem",
    "buyNow",
    "payNow",
    "logoutAll",
    "signOut",
    "sign-out",
    "delete_account",
    "Quitar",
    "Vaciar carrito",
    "Cerrar sesión",
    "cerrarSesion",
    "Sign out",
    "Purchase now",
  ]) {
    assert.equal(hasDestructiveLexicon(value), true, `${value} tiene que frenar el click`);
  }

  // Palabras que contienen la raíz sin ser el verbo siguen seguras.
  for (const value of ["payload", "dropdown", "buyer", "comprare", "recomprar"]) {
    assert.equal(hasDestructiveLexicon(value), false, `${value} no es una acción destructiva`);
  }

  // Un canal por caso: si el `id`, el `testid` o el nombre accesible dejan de
  // matchear, el test lo ve. Y el motivo importa: "unclassified" también es
  // `click: false`, pero no es la política diciendo "destructivo".
  const blocked = (target: ClickTarget) => {
    const decision = classifyClick(target);
    assert.equal(decision.click, false, `${target.id ?? target.testId ?? target.accessibleName} se clickeó`);
    if (!decision.click) assert.equal(decision.reason, "not-safe");
  };

  blocked({ tag: "button", type: "button", inForm: false, id: "deleteAccount", accessibleName: "" });
  blocked({ tag: "button", type: "button", inForm: false, testId: "removeItem", accessibleName: "" });
  blocked({ tag: "button", type: "button", inForm: false, accessibleName: "Quitar" });
  blocked({ tag: "button", type: "button", inForm: false, accessibleName: "Vaciar carrito" });
});

test("un control que existe y no se pudo accionar no se disfraza de ausente", () => {
  // `absent` means the pass did not reproduce the probe. A probe that exists but
  // could not run is its own reason, and its label has to say so.
  assert.equal(discoveryOutcome({ status: "OMITIDO", skipReason: "unactionable" }), "unactionable");
  assert.match(skipReasonLabel("unactionable"), /no se pudo aplicar/);
  assert.match(skipReasonLabel("absent"), /no se reprodujo/);
});

test("la etiqueta de not-safe dice que la política lo rechazó", () => {
  // The audit asked it to stop reading like a shrug: the motive is one of three.
  assert.match(skipReasonLabel("not-safe"), /submit/);
  assert.match(skipReasonLabel("not-safe"), /léxico/);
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

test("dos tarjetas con la misma clase no se confunden en el delta", () => {
  // Two `.card` nodes share the selector string, so the Map kept one of them and
  // the card that grew never became the offender (audit P2-6).
  const before = [
    { selector: ".card", index: 0, tag: "article", display: "none", width: 0 },
    { selector: ".card", index: 1, tag: "article", display: "block", width: 300 },
  ];
  const after = [
    { selector: ".card", index: 0, tag: "article", display: "block", width: 1300 },
    { selector: ".card", index: 1, tag: "article", display: "block", width: 300 },
  ];
  assert.deepEqual(offenderFromDelta(before, after, 1280), { selector: ".card", tag: "article" });
});

test("un prior que solo quedó fuera del tope no se declara ausente", () => {
  assert.equal(discoveryOutcome({ status: "OMITIDO", skipReason: "unverified" }), "unverified");
  assert.match(skipReasonLabel("unverified"), /no se re-probó/);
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

test("un contenedor que creció en alto es el que abrió el probe", () => {
  const before = [
    { selector: "#more", tag: "details", display: "block", width: 1232, height: 24 },
    { selector: ".panel", tag: "div", display: "block", width: 1232, height: 76 },
  ];
  const after = [
    { selector: "#more", tag: "details", display: "block", width: 1232, height: 100 },
    { selector: ".panel", tag: "div", display: "block", width: 1232, height: 76 },
  ];

  // A closed <details> keeps its children's width: the height is the only
  // signal that something appeared, and only the container grew.
  assert.deepEqual(
    openedContainers(before, after).map((node) => node.selector),
    ["#more"]
  );
});

test("sin crecimiento de alto no hay nada que revisar", () => {
  const before = [{ selector: "#more", tag: "details", display: "block", width: 1232, height: 100 }];
  const after = [{ selector: "#more", tag: "details", display: "block", width: 1240, height: 102 }];
  assert.deepEqual(openedContainers(before, after), []);
});

test("el presupuesto de teclado son ocho Tabs", () => {
  assert.equal(DISCOVERY_LIMITS.tabs, 8);
});

test("el foco perdido y la serie cortada se dicen con sus palabras", () => {
  assert.equal(focusFindingLabel(null), "el foco no cae en un control");
  assert.equal(focusFindingLabel("body"), "el foco no cae en un control");
  assert.equal(focusFindingLabel("#buy"), "foco en #buy");
  assert.match(skipReasonLabel("repeat"), /foco no cambió dos veces/);
});

test("un hallazgo sin cambio geométrico se cuenta como probado, no como sin efecto", () => {
  const signalFinding = discoveryOutcome({ status: "ADVERTENCIA", probeEffect: "none" });
  assert.equal(signalFinding, "tested");

  // A probe that ran, changed nothing and found nothing is the only "no effect".
  assert.equal(discoveryOutcome({ status: "OK", probeEffect: "none" }), "no-effect");
  assert.equal(discoveryOutcome({ status: "OK", probeEffect: "changed" }), "tested");
});

test("el motivo del corte viaja al panel y no se disfraza de sin efecto", () => {
  assert.equal(discoveryOutcome({ status: "OMITIDO", skipReason: "navigation", probeEffect: "none" }), "navigation");
  assert.equal(discoveryOutcome({ status: "OMITIDO", skipReason: "budget", probeEffect: "none" }), "budget");
  assert.equal(discoveryOutcome({ status: "OMITIDO", skipReason: "repeat", probeEffect: "none" }), "repeat");
});

test("un checkbox se puede clickear porque el segundo click lo devuelve", () => {
  const decision = classifyClick({ tag: "input", type: "checkbox", inForm: false, accessibleName: "Acepto" });
  assert.equal(decision.click, true);
  if (decision.click) assert.equal(decision.toggle, true);
});

test("un checkbox tapado por el léxico destructivo no se clickea igual", () => {
  const decision = classifyClick({ tag: "input", type: "checkbox", inForm: false, accessibleName: "Eliminar todo" });
  assert.equal(decision.click, false);
});

test("la navegación tiene su propio motivo, no se reporta como presupuesto", () => {
  assert.match(skipReasonLabel("navigation"), /navegó fuera de la ruta/);
});

test("el tiempo de un probe se recorta al reloj que queda", () => {
  // The clock used to only stop the queue between probes: three expiring hovers
  // cost 12 s against a 2.5 s budget. Each action gets what is left, capped.
  assert.equal(probeTimeoutMs(2500), 2500);
  assert.equal(probeTimeoutMs(5000), PROBE_ACTION_TIMEOUT_MS);
  assert.equal(probeTimeoutMs(900), 900);
  assert.equal(probeTimeoutMs(0), 250);
  assert.equal(probeTimeoutMs(120), 250);
});

test("solo un corte por reloj declara el presupuesto agotado", () => {
  // A navigation cut fills the same `cut` list. Reporting it as "clock spent"
  // contradicted the panel's own "cut by budget: 0".
  assert.equal(budgetExhaustedFrom("budget", 3), true);
  assert.equal(budgetExhaustedFrom("navigation", 3), false);
  assert.equal(budgetExhaustedFrom("budget", 0), false);
  assert.equal(budgetExhaustedFrom("absent", 2), false);
});
