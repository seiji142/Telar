import { test } from "node:test";
import assert from "node:assert/strict";

import { buildUrlAdvisorPrompt, buildUrlLocalSuggestions } from "../src/lib/url-advisor.ts";
import type { QaFlowRecord } from "../src/db/schema.ts";

function externalFlow(): QaFlowRecord {
  return {
    id: 1,
    projectId: 7,
    code: "EXT-01",
    name: "Auditoría pasiva de /panel",
    category: "happy_path",
    route: "/panel",
    status: "ADVERTENCIA",
    humanEdited: false,
    businessRule: "",
    durationMs: 400,
    steps: [
      {
        id: "s1",
        order: 1,
        action: "goto",
        selector: "/panel",
        selectorStrategy: "url",
        label: "Abrir https://sitio.example/panel?t=abc",
        value: "https://sitio.example/panel?t=abc",
        status: "OK",
        durationMs: 120,
      },
    ],
    diagnostics: {
      summary: "Auditoría pasiva con hallazgos medidos.",
      errorType: "none",
      desktopStatus: "OK",
      engine: "playwright",
      consoleErrors: [
        { level: "error", message: "Uncaught TypeError: boom", source: "app.js", line: 42 },
      ],
      networkEvents: [
        { method: "GET", url: "/api/datos", status: 500, durationMs: 80 },
        { method: "GET", url: "/api/ok", status: 200, durationMs: 20 },
      ],
      domMutations: [],
      visualIssue: {
        viewport: "375×812",
        kind: "overflow",
        selector: "#tabla",
        metric: "documentElement.scrollWidth",
        expected: "≤ 375px",
        measured: "457px (+82px)",
        details: "#tabla excede el viewport.",
      },
      axeViolations: [
        {
          ruleId: "color-contrast",
          impact: "serious",
          wcagTags: ["wcag2aa"],
          selector: "#localServer",
          viewport: "both",
          description: "Elements must meet minimum color contrast ratio thresholds",
          failureSummary: "Fix any of the following: contrast 2.1 is below 4.5",
          helpUrl: "https://dequeuniversity.com/rules/axe/color-contrast",
        },
        {
          ruleId: "label",
          impact: "critical",
          wcagTags: ["wcag2a"],
          selector: "#token",
          viewport: "both",
          description: "Form elements must have labels",
          failureSummary: "Fix any of the following: missing label",
          helpUrl: "https://dequeuniversity.com/rules/axe/label",
        },
      ],
      mobileAudit: {
        viewport: "375×812",
        devicePreset: "Chromium headless",
        status: "ADVERTENCIA",
        overflowPx: 82,
        tapTargetViolations: 1,
        brokenImages: 1,
        brokenImageOffenders: [{ selector: "#logo", src: "/missing.png" }],
        minInputFontPx: 12,
        metaViewportOk: false,
        clsScore: 0.14,
        checks: [
          {
            id: "overflow",
            label: "Sin overflow horizontal",
            pass: false,
            measured: "457px (+82px)",
            expected: "≤ 375px",
            library: "playwright-geometry",
          },
        ],
      },
      tapTargetOffenders: [{ selector: "#mini", widthPx: 18, heightPx: 18, tag: "button" }],
      visualEvidence: {
        sceneKey: "live-ext-01",
        viewport: "mobile",
        dimensions: "375×812",
        beforePath: "/api/snapshots/1/before.png",
        afterPath: null,
        hasBeforeCapture: true,
        hasAfterCapture: false,
        beforeCapturedAt: "2026-12-16T10:00:00.000Z",
        afterCapturedAt: null,
        pixelDiffPercent: null,
        changedPixels: null,
        captionBefore: "Captura real",
        captionAfter: "Captura real",
      },
    },
    involvedFiles: [],
    estimatedRepairTokens: 0,
    createdAt: new Date("2026-12-16T10:00:00.000Z"),
    updatedAt: new Date("2026-12-16T10:00:00.000Z"),
  };
}

test("las recomendaciones URL salen de las mediciones y no traen snippets ni filePath", () => {
  const suggestions = buildUrlLocalSuggestions([externalFlow()], "both", new Set());
  assert.ok(suggestions.length >= 6);
  for (const suggestion of suggestions) {
    assert.equal(suggestion.filePath, "");
    assert.equal(suggestion.beforeSnippet, "");
    assert.equal(suggestion.afterSnippet, "");
    assert.ok(suggestion.title.length > 0);
    assert.ok(suggestion.rationale.length > 0);
  }

  const titles = suggestions.map((suggestion) => suggestion.title).join("\n");
  assert.match(titles, /color-contrast/);
  assert.match(titles, /label/);
  assert.match(titles, /overflow horizontal móvil \(\+82px\)/);
  assert.match(titles, /error\(es\) de consola/);
  assert.match(titles, /respuesta\(s\) fallida\(s\) de red/);

  const contrast = suggestions.find((suggestion) => suggestion.title.includes("color-contrast"));
  assert.ok(contrast);
  assert.match(contrast.rationale, /#localServer/);
  assert.match(contrast.rationale, /https:\/\/sitio\.example\/panel\?t=abc/);
});

test("el alcance y los títulos ya existentes filtran las recomendaciones URL", () => {
  const onlyUi = buildUrlLocalSuggestions([externalFlow()], "ui_ux", new Set());
  assert.ok(onlyUi.length > 0);
  assert.ok(onlyUi.every((suggestion) => suggestion.category === "ui_ux"));

  const all = buildUrlLocalSuggestions([externalFlow()], "both", new Set());
  const blocked = new Set([all[0].title]);
  const filtered = buildUrlLocalSuggestions([externalFlow()], "both", blocked);
  assert.ok(filtered.every((suggestion) => suggestion.title !== all[0].title));
});

test("el prompt URL incluye axe, móvil, consola/red y capturas", () => {
  const payload = buildUrlAdvisorPrompt(
    { name: "Portal", framework: "HTML / JavaScript" },
    [externalFlow()],
    "both"
  );
  const parsed = JSON.parse(payload);
  assert.equal(parsed.modo, "url-externa");
  assert.equal(parsed.politica.includes("sin filePath"), true);
  const flow = parsed.hallazgosMedidos[0];
  assert.equal(flow.url, "https://sitio.example/panel?t=abc");
  assert.equal(flow.axe[0].rule, "color-contrast");
  assert.equal(flow.axe[0].selector, "#localServer");
  assert.equal(flow.mobile.overflowPx, 82);
  assert.equal(flow.mobile.tapTargetViolations, 1);
  assert.equal(flow.consoleErrors[0].message, "Uncaught TypeError: boom");
  assert.equal(flow.networkFailures.length, 1);
  assert.equal(flow.networkFailures[0].status, 500);
  assert.equal(flow.captures.hasBeforeCapture, true);
  assert.equal(flow.captures.beforePath, "/api/snapshots/1/before.png");
});
