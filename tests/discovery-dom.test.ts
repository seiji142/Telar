import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

import { resolveBrowser } from "../src/lib/browser.ts";
import { openedContainers } from "../src/lib/discovery/delta.ts";
import { readCensus, readClippedText, readRevealedCoverage, readSnap, readUnreachableControls } from "../src/lib/discovery/page-probes.ts";

const FIXTURE = path.join("tests", "fixtures", "teclado-tapado");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

/** Serves the fixture without starting the app: these probes only need a page. */
async function serveFixture(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const relative = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
    try {
      const body = await readFile(path.join(FIXTURE, relative));
      response.writeHead(200, { "content-type": TYPES[path.extname(relative)] ?? "text/plain" });
      response.end(body);
    } catch {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

// Without a binary the probes cannot run: skip instead of failing, so CI (which
// has no Chrome) stays honest about what it did not prove.
const resolution = resolveBrowser();
const missing = resolution ? false : "sin navegador: resolveBrowser() devolvió null";
const snapshotArgs = {
  selector: '[data-testid="more-summary"]',
  deviceWidth: 1280,
  cap: 200,
  scope: "parent" as const,
};

test("un control revelado y tapado se detecta sobre una página real", { skip: missing }, async () => {
  const server = await serveFixture();
  const browser = await chromium.launch({ executablePath: resolution!.executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(server.url, { waitUntil: "load" });

    const before = await page.evaluate(readSnap, snapshotArgs);
    await page.locator('[data-testid="more-summary"]').click();
    await page.waitForTimeout(150);
    const after = await page.evaluate(readSnap, snapshotArgs);

    // The trap this test exists for: a closed <details> already reports the full
    // width of its children, so only the height proves that something opened.
    const beforeMore = before.nodes.find((node) => node.selector === "#more");
    const afterMore = after.nodes.find((node) => node.selector === "#more");
    assert.ok(beforeMore && afterMore, "el contenedor #more tiene que estar en el censo");
    assert.equal(beforeMore.width, afterMore.width, "el ancho no distingue abierto de cerrado");
    assert.ok((afterMore.height ?? 0) > (beforeMore.height ?? 0) + 8, "la altura tiene que crecer");

    assert.deepEqual(
      openedContainers(before.nodes, after.nodes).map((node) => node.selector),
      ["#more"]
    );

    const findings = await page.evaluate(readRevealedCoverage, { containers: ["#more"], cap: 3 });
    assert.deepEqual(findings, [{ selector: "#buy", coveredBy: ".overlay", inViewport: true }]);

    // The same container clips a text: measured on the same state, not after it.
    const clipped = await page.evaluate(readClippedText, { containers: ["#more"], cap: 3 });
    assert.deepEqual(clipped, [{ selector: ".clipped", excessPx: clipped[0]?.excessPx }]);
    assert.ok((clipped[0]?.excessPx ?? 0) > 60, "el texto tiene que sobrar de verdad");

    // Designed truncation announces itself: an ellipsis is not the silent cut
    // this probe exists to find.
    await page.addStyleTag({ content: ".clipped { text-overflow: ellipsis; }" });
    const withEllipsis = await page.evaluate(readClippedText, { containers: ["#more"], cap: 3 });
    assert.deepEqual(withEllipsis, []);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("el control con tabindex negativo se reporta y el alcanzable no", { skip: missing }, async () => {
  const server = await serveFixture();
  const browser = await chromium.launch({ executablePath: resolution!.executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(server.url, { waitUntil: "load" });

    const unreachable = await page.evaluate(readUnreachableControls, 5);
    assert.ok(unreachable.includes('[data-testid="skipped"]'), "el control con tabindex=-1 tiene que aparecer");
    assert.ok(!unreachable.includes("#buy"), "un control alcanzable no se reporta");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("el censo corre adentro de la página, sin helpers de módulo", { skip: missing }, async () => {  // Playwright serializes only the function: if `readCensus` calls a module
  // helper, the page throws ReferenceError and the whole real run degrades to
  // the static heuristic. Today's bundle inlines the helper by luck.
  const server = await serveFixture();
  const browser = await chromium.launch({ executablePath: resolution!.executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(server.url, { waitUntil: "load" });

    const census = await page.evaluate(readCensus, { viewportHeight: 720, cap: 200 });
    assert.ok(
      census.disclosures.includes('[data-testid="more-summary"]'),
      "el <summary> tiene que aparecer como disclosure"
    );
    assert.ok(census.buttons.includes("#safe"), "el botón sano se censa");
    assert.ok(census.buttons.includes('[data-testid="skipped"]'), "el control con role=button se censa");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("un tooltip hermano, fuera del subtree, entra en el snapshot del hover", { skip: missing }, async () => {
  // Same false green as the portal, one step closer: the tooltip is a sibling
  // inside `main`. It is not in the host subtree and not a body-level branch, so
  // the snapshot lost it when it opened.
  const browser = await chromium.launch({ executablePath: resolution!.executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.setContent(`<style>
      .host { padding: 8px 12px; border: 1px solid #333; display: inline-block; }
      .host:hover + .tip { display: block; }
      .tip { display: none; position: absolute; top: 200px; left: 0; width: 400px; height: 40px; background: #eee; }
    </style>
    <main><div class="host" id="host">Hover</div><div class="tip" id="tip" role="tooltip">Tip</div></main>`);

    const snapArgs = { selector: "#host", deviceWidth: 1280, cap: 50, scope: "self" as const };
    const before = await page.evaluate(readSnap, snapArgs);
    await page.locator("#host").hover();
    const after = await page.evaluate(readSnap, snapArgs);

    const beforeTip = before.nodes.find((node) => node.selector === ".tip");
    const afterTip = after.nodes.find((node) => node.selector === ".tip");
    assert.ok(beforeTip, "el tip cerrado entra por la pasada de ocultos");
    assert.equal(beforeTip.display, "none");
    assert.ok(afterTip, "el tip hermano abierto tiene que entrar en el snapshot");
    assert.notEqual(afterTip.display, "none");
  } finally {
    await browser.close();
  }
});

test("un tooltip montado fuera del subtree se ve en el snapshot del hover", { skip: missing }, async () => {
  // Radix and Headless UI portal the tooltip to the body. While closed it is
  // `display:none`, so the hidden pass included it; when it opens it stopped
  // being hidden and left the snapshot, which made the probe look inert.
  const browser = await chromium.launch({ executablePath: resolution!.executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.setContent(`<style>
      .host { padding: 8px; border: 1px solid #333; display: inline-block; }
      #tip { display: none; position: fixed; top: 400px; left: 400px; width: 200px; height: 40px; background: #eee; }
    </style>
    <main><div class="host" id="host">Hover</div></main>
    <div id="tip" role="tooltip">Tooltip</div>
    <script>
      document.getElementById("host").addEventListener("mouseenter", function () {
        document.getElementById("tip").style.display = "block";
      });
    </script>`);

    const snapArgs = { selector: "#host", deviceWidth: 1280, cap: 50, scope: "self" as const };
    const before = await page.evaluate(readSnap, snapArgs);
    await page.locator("#host").hover();
    const after = await page.evaluate(readSnap, snapArgs);

    const beforeTip = before.nodes.find((node) => node.selector === "#tip");
    const afterTip = after.nodes.find((node) => node.selector === "#tip");
    assert.ok(beforeTip, "el tooltip cerrado entra por la pasada de ocultos");
    assert.equal(beforeTip.display, "none");
    assert.ok(afterTip, "el tooltip abierto tiene que entrar en el snapshot posterior");
    assert.notEqual(afterTip.display, "none");
    assert.ok(afterTip.width > 1, "y con ancho medible, para que el delta lo vea");
  } finally {
    await browser.close();
  }
});

test("los selectores que devuelve el censo son usables con clases de Tailwind", { skip: missing }, async () => {
  // `.sm:px-4` and `.w-[10px]` are ordinary Tailwind utilities. Unescaped, they
  // are not valid CSS: querySelector throws and the whole real run falls back to
  // the static heuristic. Every selector the probes hand back has to be usable.
  const browser = await chromium.launch({ executablePath: resolution!.executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.setContent(`<style>
      .sm\\:px-4 { padding: 4px; }
      .w-\\[10px\\] { width: 10px; height: 10px; }
    </style>
    <div class="sm:px-4">Variante</div>
    <div class="w-[10px]">Arbitraria</div>
    <button class="sm:px-4">Boton</button>
    <div class="w-[10px]" role="button" tabindex="-1">Inalcanzable</div>
    <div style="position: relative; display: inline-block">
      <button class="sm:px-4" type="button">Tapado</button>
      <span style="position: absolute; inset: 0; z-index: 2"></span>
    </div>`);

    const snap = await page.evaluate(readSnap, { selector: "body", deviceWidth: 1280, cap: 50, scope: "self" as const });
    const census = await page.evaluate(readCensus, { viewportHeight: 720, cap: 200 });
    const unreachable = await page.evaluate(readUnreachableControls, 5);
    const coverage = await page.evaluate(readRevealedCoverage, { containers: ["body"], cap: 5 });
    const clipped = await page.evaluate(readClippedText, { containers: ["body"], cap: 5 });
    const selectors = [
      ...snap.nodes.map((node) => node.selector),
      ...census.buttons,
      ...census.disclosures,
      ...census.boxes.map((box) => box.selector),
      ...unreachable,
      ...coverage.map((finding) => finding.selector),
      ...clipped.map((finding) => finding.selector),
    ].filter((selector) => selector !== "body" && selector !== "html");

    assert.ok(
      selectors.some((selector) => selector.includes("\\:")),
      "la clase con `:` tiene que salir escapada"
    );
    for (const selector of selectors) {
      const count = await page.locator(selector).count();
      assert.ok(count >= 1, `${selector} tiene que matchear al menos un nodo`);
    }
  } finally {
    await browser.close();
  }
});
