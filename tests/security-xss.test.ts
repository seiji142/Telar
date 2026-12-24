import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { isBrowserAvailable } from "../src/lib/browser.ts";
import {
  buildXssPayloads,
  payloadIsBenign,
  SECURITY_PAYLOAD_VERSION,
  XSS_PAYLOAD_TEMPLATES,
} from "../src/lib/security/payloads.ts";
import { scanXss } from "../src/lib/security/scan-xss.ts";
import { SecurityBudget } from "../src/lib/security/scope.ts";
import { startSecurityFixture } from "./fixtures/security-fixture-server.mjs";

test("payload corpus is versioned and benign", () => {
  assert.match(SECURITY_PAYLOAD_VERSION, /^\d{4}-\d{2}-\d{2}\.\d+$/);
  const payloads = buildXssPayloads("abc123");
  assert.ok(payloads.length >= 2);
  assert.ok(XSS_PAYLOAD_TEMPLATES.every((template) => payloadIsBenign(template.replace("{nonce}", "abc123"))));
  for (const payload of payloads) {
    assert.equal(payloadIsBenign(payload), true, `payload must be inert: ${payload}`);
    assert.equal(/<script|onerror|onload|javascript:|https?:\/\//i.test(payload), false);
  }
});

test("XSS reflected probe finds high-confidence finding in vulnerable fixture and blocks external requests", async (t) => {
  if (!isBrowserAvailable()) {
    t.skip("Chromium binary not available");
    return;
  }
  const fixture = await startSecurityFixture("vulnerable");
  const source = await readFile(
    path.join(process.cwd(), "tests", "fixtures", "security-vulnerable", "app", "search", "page.ts"),
    "utf8"
  );
  try {
    // CI runners can be slow launching Chromium; the production default stays
    // 15s and the explicit budget test below still proves the stop path.
    const budget = new SecurityBudget({ maxRequests: 30, maxDurationMs: 60_000 });
    const result = await scanXss({
      baseUrl: fixture.url,
      routes: [{ route: "/search?q=test", url: `${fixture.url}/search?q=test` }],
      files: [{ filePath: "app/search/page.ts", content: source, route: "/search" }],
      budget,
      nonce: "deadbeef",
    });
    assert.equal(result.status, "ok", result.reason);
    const finding = result.findings.find((item) => item.kind === "xss-reflected");
    assert.ok(finding, "expected reflected XSS finding");
    assert.equal(finding.code, "SEC-03");
    assert.equal(finding.severity, "alto");
    assert.equal(finding.confidence, "alta");
    assert.equal(finding.findingKey, "xss:GET:/search:q");
    assert.equal(finding.filePath, "app/search/page.ts");
    assert.ok(typeof finding.line === "number" && finding.line > 0);
    const evidence = finding.evidence as {
      request?: { method: string; url: string; query?: Record<string, string> };
      response?: { status: number };
      dom?: string;
    };
    assert.equal(evidence.request?.method, "GET");
    assert.equal(evidence.request?.query?.q, "<qa-xss-probe-deadbeef>");
    assert.equal(evidence.response?.status, 200);
    assert.match(evidence.dom ?? "", /<qa-xss-probe-deadbeef>/i);
    assert.ok(budget.blockedRequests.some((url) => url.includes("example.com/qa-external.png")));
    assert.ok(result.requestsUsed <= 30);
  } finally {
    await fixture.close();
  }
});

test("XSS reflected probe does not report on the healthy fixture", async (t) => {
  if (!isBrowserAvailable()) {
    t.skip("Chromium binary not available");
    return;
  }
  const fixture = await startSecurityFixture("healthy");
  const source = await readFile(
    path.join(process.cwd(), "tests", "fixtures", "security-healthy", "app", "search", "page.ts"),
    "utf8"
  );
  try {
    const result = await scanXss({
      baseUrl: fixture.url,
      routes: [{ route: "/search?q=test", url: `${fixture.url}/search?q=test` }],
      files: [{ filePath: "app/search/page.ts", content: source, route: "/search" }],
      budget: new SecurityBudget({ maxRequests: 30, maxDurationMs: 60_000 }),
      nonce: "cafebabe",
    });
    assert.equal(result.status, "ok", result.reason);
    assert.deepEqual(result.findings, []);
  } finally {
    await fixture.close();
  }
});

test("XSS probe discovers GET forms on mapped routes", async (t) => {
  if (!isBrowserAvailable()) {
    t.skip("Chromium binary not available");
    return;
  }
  const fixture = await startSecurityFixture("vulnerable");
  try {
    const result = await scanXss({
      baseUrl: fixture.url,
      routes: [{ route: "/", url: `${fixture.url}/` }],
      files: [],
      budget: new SecurityBudget({ maxRequests: 30, maxDurationMs: 60_000 }),
      nonce: "feedface",
    });
    assert.equal(result.status, "ok", result.reason);
    const finding = result.findings.find((item) => item.findingKey === "xss:GET:/search:q");
    assert.ok(finding, "expected XSS finding from GET form action");
    assert.equal(finding.confidence, "alta");
  } finally {
    await fixture.close();
  }
});

test("XSS probe respects the request budget and never posts", async (t) => {
  if (!isBrowserAvailable()) {
    t.skip("Chromium binary not available");
    return;
  }
  const fixture = await startSecurityFixture("vulnerable");
  try {
    const budget = new SecurityBudget({ maxRequests: 1, maxDurationMs: 20_000 });
    const result = await scanXss({
      baseUrl: fixture.url,
      routes: [{ route: "/search?q=test", url: `${fixture.url}/search?q=test` }],
      files: [],
      budget,
      nonce: "12345678",
    });
    assert.equal(result.status, "partial");
    assert.match(result.reason ?? "", /máximo de requests/i);
    assert.ok(budget.requestsUsed <= 1);
    for (const finding of result.findings) {
      assert.equal((finding.evidence as { request?: { method: string } }).request?.method, "GET");
    }
  } finally {
    await fixture.close();
  }
});

test("XSS probe validates routes outside loopback without navigating", async (t) => {
  if (!isBrowserAvailable()) {
    t.skip("Chromium binary not available");
    return;
  }
  const budget = new SecurityBudget();
  const result = await scanXss({
    baseUrl: "http://127.0.0.1:3312",
    routes: [{ route: "/", url: "http://example.com/?q=test" }],
    files: [],
    budget,
  });
  assert.deepEqual(result.findings, []);
  assert.ok(budget.blockedRequests.some((url) => url.includes("example.com")));
});
