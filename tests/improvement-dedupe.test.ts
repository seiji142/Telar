import { test } from "node:test";
import assert from "node:assert/strict";

import {
  axeFindingKey,
  collectCoveredFindingKeys,
  deriveSuggestionKeys,
  isFindingCovered,
  mobileFindingKey,
} from "../src/lib/improvement-dedupe.ts";
import {
  buildUrlAdvisorPrompt,
  buildUrlLocalSuggestions,
  hasUncoveredUrlFindings,
} from "../src/lib/url-advisor.ts";
import type { QaFlowRecord } from "../src/db/schema.ts";

function measuredFlow(): QaFlowRecord {
  return {
    id: 1,
    projectId: 118,
    code: "EXT-01",
    name: "Auditoría pasiva de /",
    category: "happy_path",
    route: "/",
    status: "ADVERTENCIA",
    humanEdited: false,
    businessRule: "",
    durationMs: 400,
    steps: [
      {
        id: "s1",
        order: 1,
        action: "goto",
        selector: "/",
        selectorStrategy: "url",
        label: "Abrir https://www.wikipedia.org/",
        value: "https://www.wikipedia.org/",
        status: "OK",
        durationMs: 120,
      },
    ],
    diagnostics: {
      summary: "Hallazgos medidos.",
      errorType: "none",
      desktopStatus: "ADVERTENCIA",
      engine: "playwright",
      consoleErrors: [],
      networkEvents: [],
      domMutations: [],
      visualIssue: null,
      axeViolations: [
        {
          ruleId: "link-in-text-block",
          impact: "serious",
          wcagTags: ["wcag2a"],
          selector: ".app-links-learn-more",
          viewport: "both",
          description: "Links must be distinguishable without relying on color",
          failureSummary: "contrast 1.32:1",
          helpUrl: "https://dequeuniversity.com/rules/axe/link-in-text-block",
        },
        {
          ruleId: "label",
          impact: "critical",
          wcagTags: ["wcag2a"],
          selector: "#searchInput",
          viewport: "mobile",
          description: "Form elements must have labels",
          failureSummary: "label hidden",
          helpUrl: "https://dequeuniversity.com/rules/axe/label",
        },
      ],
      mobileAudit: {
        viewport: "375×812",
        devicePreset: "Chromium headless",
        status: "ADVERTENCIA",
        overflowPx: 82,
        tapTargetViolations: 0,
        minInputFontPx: 14,
        metaViewportOk: true,
        clsScore: 0.02,
        checks: [],
      },
      visualEvidence: {
        sceneKey: "live-ext-01",
        viewport: "mobile",
        dimensions: "375×812",
        beforePath: "/api/snapshots/1/before.png",
        afterPath: null,
        hasBeforeCapture: true,
        hasAfterCapture: false,
        beforeCapturedAt: "2026-12-19T10:00:00.000Z",
        afterCapturedAt: null,
        pixelDiffPercent: null,
        changedPixels: null,
        captionBefore: "Captura real",
        captionAfter: "Captura real",
      },
    },
    involvedFiles: [],
    estimatedRepairTokens: 0,
    createdAt: new Date("2026-12-19T10:00:00.000Z"),
    updatedAt: new Date("2026-12-19T10:00:00.000Z"),
  };
}

function wikipediaFlows(): QaFlowRecord[] {
  const first = measuredFlow();
  const second: QaFlowRecord = {
    ...measuredFlow(),
    id: 2,
    code: "EXT-02",
    route: "/wiki/Wikipedia:Portada",
    steps: [
      {
        id: "s1",
        order: 1,
        action: "goto",
        selector: "/wiki/Wikipedia:Portada",
        selectorStrategy: "url",
        label: "Abrir https://es.wikipedia.org/wiki/Wikipedia:Portada",
        value: "https://es.wikipedia.org/wiki/Wikipedia:Portada",
        status: "OK",
        durationMs: 120,
      },
    ],
  };
  return [first, second];
}

test("las claves canónicas se derivan de route y sourceSignal sin columna nueva", () => {
  const flows = [measuredFlow()];
  assert.deepEqual(
    deriveSuggestionKeys(
      {
        route: "https://www.wikipedia.org/",
        sourceSignal: "@axe-core/playwright · link-in-text-block · .app-links-learn-more",
      },
      flows
    ),
    ["axe:link-in-text-block:.app-links-learn-more@https://www.wikipedia.org/"]
  );
  assert.deepEqual(
    deriveSuggestionKeys(
      {
        route: "https://www.wikipedia.org/",
        sourceSignal: "playwright-geometry · input-font",
      },
      flows
    ),
    ["mobile:input-font@https://www.wikipedia.org/"]
  );
});

test("las filas legadas del proyecto 118 se normalizan a claves de hallazgo", () => {
  const flows = wikipediaFlows();
  const imp01 = deriveSuggestionKeys(
    {
      route: "/",
      sourceSignal: "link-in-text-block (selector .app-links-learn-more)",
    },
    flows
  );
  assert.ok(
    imp01.includes(
      axeFindingKey(
        "https://www.wikipedia.org/",
        "link-in-text-block",
        ".app-links-learn-more"
      )
    )
  );

  const imp03 = deriveSuggestionKeys(
    {
      route: "/",
      sourceSignal: "input-font (medido 14px) & viewport-meta (ausente)",
    },
    flows
  );
  assert.ok(imp03.includes(mobileFindingKey("https://www.wikipedia.org/", "input-font")));
  assert.ok(imp03.includes(mobileFindingKey("https://www.wikipedia.org/", "viewport-meta")));

  const imp06 = deriveSuggestionKeys(
    {
      route: "/wiki/Wikipedia:Portada",
      sourceSignal:
        "axe:aria-allowed-attr selector .mw-customtoggle-main-tfa (desktop & mobile)",
    },
    flows
  );
  const covered = new Set(imp06);
  assert.equal(
    isFindingCovered(
      axeFindingKey(
        "https://es.wikipedia.org/wiki/Wikipedia:Portada",
        "aria-allowed-attr",
        ".mw-customtoggle-main-tga"
      ),
      covered
    ),
    true
  );

  const imp07 = deriveSuggestionKeys(
    {
      route: "/wiki/Wikipedia:Portada",
      sourceSignal:
        "mobile:overflow measured 1120px (+745px); mobile:target-size 12 elementos < 24px",
    },
    flows
  );
  assert.ok(
    imp07.includes(
      mobileFindingKey("https://es.wikipedia.org/wiki/Wikipedia:Portada", "overflow")
    )
  );
  assert.ok(
    imp07.includes(
      mobileFindingKey("https://es.wikipedia.org/wiki/Wikipedia:Portada", "target-size")
    )
  );
});

test("dos corridas locales seguidas producen las mismas claves y la segunda no agrega nada", () => {
  const flows = [measuredFlow()];
  const first = buildUrlLocalSuggestions(flows, "both", new Set());
  assert.ok(first.length >= 2);
  const covered = collectCoveredFindingKeys(
    first.map((suggestion) => ({
      route: suggestion.route,
      sourceSignal: suggestion.sourceSignal,
    })),
    flows
  );
  const second = buildUrlLocalSuggestions(flows, "both", new Set(), covered);
  assert.deepEqual(second, []);
  const coveredAgain = collectCoveredFindingKeys(
    first.map((suggestion) => ({
      route: suggestion.route,
      sourceSignal: suggestion.sourceSignal,
    })),
    flows
  );
  assert.deepEqual([...coveredAgain].sort(), [...covered].sort());
});

test("el catálogo del prompt marca cubierto solo lo que ya existe", () => {
  const flows = [measuredFlow()];
  const first = buildUrlLocalSuggestions(flows, "both", new Set());
  const covered = collectCoveredFindingKeys(
    first.map((suggestion) => ({
      route: suggestion.route,
      sourceSignal: suggestion.sourceSignal,
    })),
    flows
  );
  const parsed = JSON.parse(
    buildUrlAdvisorPrompt({ name: "Portal", framework: "HTML" }, flows, "both", covered)
  );
  assert.ok(parsed.catalogoHallazgos.length >= first.length);
  assert.equal(
    parsed.catalogoHallazgos.every((finding: { cubierto: boolean }) => finding.cubierto),
    true
  );
  assert.equal(parsed.catalogoHallazgos[0].ref, "F1");
});

test("con todo el catálogo cubierto el asesor no tiene hallazgos nuevos", () => {
  const flows = [measuredFlow()];
  const first = buildUrlLocalSuggestions(flows, "both", new Set());
  const covered = collectCoveredFindingKeys(
    first.map((suggestion) => ({
      route: suggestion.route,
      sourceSignal: suggestion.sourceSignal,
    })),
    flows
  );
  assert.equal(hasUncoveredUrlFindings(flows, covered), false);
  assert.equal(hasUncoveredUrlFindings(flows, new Set()), true);
});
