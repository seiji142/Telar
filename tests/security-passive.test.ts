import { test } from "node:test";
import assert from "node:assert/strict";

import { SecurityBudget } from "../src/lib/security/scope.ts";
import {
  detectMixedContent,
  parseSetCookie,
  scanPassive,
} from "../src/lib/security/scan-passive.ts";
import { startSecurityFixture } from "./fixtures/security-fixture-server.mjs";

test("passive scan reports missing headers, cookie flags and wildcard CORS on vulnerable fixture", async () => {
  const fixture = await startSecurityFixture("vulnerable");
  try {
    const result = await scanPassive({ baseUrl: fixture.url, budget: new SecurityBudget() });
    assert.equal(result.status, "ok");
    assert.ok(result.requestsUsed >= 1);
    const keys = result.findings.map((finding) => finding.findingKey);
    assert.ok(keys.includes("passive:header:content-security-policy"));
    assert.ok(keys.includes("passive:header:x-content-type-options"));
    assert.ok(keys.includes("passive:header:x-frame-options"));
    assert.ok(keys.includes("passive:cookie:session:httponly"));
    assert.ok(keys.includes("passive:cookie:session:samesite"));
    assert.ok(keys.includes("passive:cookie:session:secure"));
    assert.ok(keys.includes("passive:cors:wildcard"));
    for (const finding of result.findings) {
      assert.equal(finding.kind, "passive");
      assert.equal(finding.code, "SEC-04");
      assert.ok(finding.severity);
      assert.ok(finding.confidence);
      assert.ok(finding.rationale.length > 0);
      assert.ok(finding.remediation.length > 0);
      assert.ok(finding.evidence.response);
    }
  } finally {
    await fixture.close();
  }
});

test("passive scan reports nothing on the healthy fixture", async () => {
  const fixture = await startSecurityFixture("healthy");
  try {
    const result = await scanPassive({ baseUrl: fixture.url, budget: new SecurityBudget() });
    assert.equal(result.status, "ok");
    assert.deepEqual(result.findings, []);
  } finally {
    await fixture.close();
  }
});

test("passive scan blocks redirects that try to leave loopback", async () => {
  const fixture = await startSecurityFixture("vulnerable");
  try {
    const budget = new SecurityBudget();
    const result = await scanPassive({
      baseUrl: `${fixture.url}/redirect-external`,
      budget,
    });
    assert.equal(result.status, "partial");
    assert.match(result.reason ?? "", /Redirect bloqueado fuera de loopback/);
    assert.deepEqual(result.findings, []);
    assert.ok(budget.blockedRequests.some((url) => url.includes("example.com/steal")));
  } finally {
    await fixture.close();
  }
});

test("passive scan respects request budget", async () => {
  const fixture = await startSecurityFixture("vulnerable");
  try {
    const budget = new SecurityBudget({ maxRequests: 1 });
    budget.consume();
    const result = await scanPassive({ baseUrl: fixture.url, budget });
    assert.equal(result.status, "partial");
    assert.match(result.reason ?? "", /Límite alcanzado/);
  } finally {
    await fixture.close();
  }
});

test("mixed content only applies to HTTPS pages with http:// assets", () => {
  const httpsMixed = detectMixedContent(
    '<script src="http://cdn.example.com/a.js"></script>',
    "https://app.example.com/"
  );
  assert.ok(httpsMixed);
  assert.equal(httpsMixed?.url, "http://cdn.example.com/a.js");
  assert.equal(
    detectMixedContent('<script src="http://cdn.example.com/a.js"></script>', "http://127.0.0.1:3000/"),
    null
  );
  const mixed = detectMixedContent(
    '<img src="http://cdn.example.com/a.png">',
    "https://127.0.0.1:3443/"
  );
  assert.ok(mixed);
  assert.equal(mixed?.url, "http://cdn.example.com/a.png");
});

test("parseSetCookie reads flags and SameSite", () => {
  const cookie = parseSetCookie("sid=abc; Path=/; HttpOnly; Secure; SameSite=None");
  assert.ok(cookie);
  assert.equal(cookie?.name, "sid");
  assert.equal(cookie?.httpOnly, true);
  assert.equal(cookie?.secure, true);
  assert.equal(cookie?.sameSite, "none");
  assert.equal(parseSetCookie("no-equals"), null);
});

test("passive scan reports timeout as failed without throwing", async () => {
  const result = await scanPassive({
    baseUrl: "http://127.0.0.1:3312/",
    budget: new SecurityBudget(),
    fetchImpl: (async () => {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    }) as typeof fetch,
  });
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "timeout");
});
