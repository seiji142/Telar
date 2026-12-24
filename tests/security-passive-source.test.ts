import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  attachPassiveSources,
  buildPassiveSourceEdit,
  isExcludedPassiveSourcePath,
  resolvePassiveSource,
} from "../src/lib/security/passive-source.ts";
import { buildLocalSecurityPatch } from "../src/lib/security/patch.ts";
import { runSecurityScan } from "../src/lib/security/scan.ts";
import { startPassiveSecurityFixture } from "./fixtures/security-passive-server.mjs";
import type { SecurityFindingDraft } from "../src/db/schema.ts";

const CONFIG_PATH = path.join(process.cwd(), "tests", "fixtures", "security-passive-app", "security-config.js");

function passiveFinding(
  rule: string,
  extra: { title?: string; evidence?: Record<string, unknown> } = {}
): SecurityFindingDraft {
  return {
    code: "SEC-04",
    kind: "passive",
    severity: "medio",
    confidence: "alta",
    title: extra.title ?? rule,
    rationale: "why",
    remediation: "how",
    filePath: null,
    line: null,
    route: "/",
    findingKey: `passive:${rule}`,
    evidence: { rule, ...(extra.evidence ?? {}) },
  };
}

const headerCsp = passiveFinding("header:content-security-policy", {
  title: "Falta Content-Security-Policy",
  evidence: { headerName: "Content-Security-Policy" },
});
const headerXcto = passiveFinding("header:x-content-type-options", {
  title: "Falta X-Content-Type-Options",
  evidence: { headerName: "X-Content-Type-Options" },
});
const cookieHttpOnly = passiveFinding("cookie:httponly", {
  title: 'Cookie "session" sin HttpOnly',
  evidence: { cookieName: "session", attribute: "httponly" },
});
const cookieSameSite = passiveFinding("cookie:samesite", {
  title: 'Cookie "session" sin SameSite',
  evidence: { cookieName: "session", attribute: "samesite" },
});
const cookieSecure = passiveFinding("cookie:secure", {
  title: 'Cookie "session" sin Secure',
  evidence: { cookieName: "session", attribute: "secure" },
});

test("passive header finding resolves to securityHeaders object and patches without losing existing entries", async () => {
  const content = await readFile(CONFIG_PATH, "utf8");
  const first = buildPassiveSourceEdit(headerCsp, "security-config.js", content);
  assert.ok(first);
  assert.equal(first?.pattern, "headers-object");
  assert.equal(first?.line, 1);
  assert.match(first?.afterContent ?? "", /"Content-Security-Policy": "default-src 'self'",/);
  assert.equal(
    first?.afterContent.includes("frame-ancestors"),
    false,
    "the CSP patch must not silently cover the separate X-Frame-Options finding"
  );
  assert.equal(
    buildPassiveSourceEdit(
      passiveFinding("header:x-frame-options", { title: "Falta protección contra clickjacking" }),
      "security-config.js",
      first!.afterContent
    )?.pattern,
    "headers-object",
    "X-Frame-Options stays independently patchable after applying CSP"
  );
  assert.match(first?.afterContent ?? "", /"X-Powered-By": "telar-fixture"/);
  const second = buildPassiveSourceEdit(headerXcto, "security-config.js", first!.afterContent);
  assert.ok(second);
  assert.match(second?.afterContent ?? "", /"Content-Security-Policy"/);
  assert.match(second?.afterContent ?? "", /"X-Content-Type-Options": "nosniff",/);
});

test("cookie findings add only the missing flags inside the literal", async () => {
  const content = await readFile(CONFIG_PATH, "utf8");
  const httpOnly = buildPassiveSourceEdit(cookieHttpOnly, "security-config.js", content);
  assert.ok(httpOnly);
  assert.equal(httpOnly?.pattern, "cookie-literal");
  assert.match(httpOnly?.afterContent ?? "", /"session=passive123; Path=\/; HttpOnly"/);
  const sameSite = buildPassiveSourceEdit(cookieSameSite, "security-config.js", content);
  assert.match(sameSite?.afterContent ?? "", /SameSite=Lax/);
  const secure = buildPassiveSourceEdit(cookieSecure, "security-config.js", content);
  assert.match(secure?.afterContent ?? "", /; Secure/);
  assert.equal(
    buildPassiveSourceEdit(cookieHttpOnly, "security-config.js", httpOnly!.afterContent),
    null,
    "adding an existing flag is a no-op"
  );
});

test("setHeader and writeHead patterns are patched at their anchor line", () => {
  const setHeaderContent = `export function applyHeaders(res) {\n  res.setHeader("X-Content-Type-Options", "nosniff");\n}\n`;
  const setHeader = buildPassiveSourceEdit(
    headerCsp,
    "src/headers.ts",
    setHeaderContent
  );
  assert.ok(setHeader);
  assert.equal(setHeader?.pattern, "set-header");
  assert.equal(setHeader?.line, 2);
  assert.match(setHeader?.afterContent ?? "", /res\.setHeader\("Content-Security-Policy", "default-src 'self'"\);/);

  const writeHeadContent = `function handle(req, res) {\n  res.writeHead(200, { "content-type": "text/html" });\n}\n`;
  const writeHead = buildPassiveSourceEdit(headerXcto, "src/server.js", writeHeadContent);
  assert.ok(writeHead);
  assert.equal(writeHead?.pattern, "write-head");
  assert.equal(writeHead?.line, 2);
  assert.equal(
    writeHead?.afterContent.split("\n")[1],
    `  res.setHeader("X-Content-Type-Options", "nosniff");`
  );
  assert.match(writeHead?.afterContent ?? "", /res\.writeHead\(200/);
});

test("ambiguous candidates, unsupported patterns, CORS and excluded paths do not resolve", () => {
  const content = `export const securityHeaders = {\n  "X-Powered-By": "x",\n};\n`;
  const ambiguous = resolvePassiveSource(headerCsp, [
    { filePath: "src/a.ts", content },
    { filePath: "src/b.ts", content },
  ]);
  assert.equal(ambiguous, null);

  assert.equal(buildPassiveSourceEdit(headerCsp, "src/plain.ts", "export const x = 1;\n"), null);
  assert.equal(
    resolvePassiveSource(passiveFinding("cors:wildcard", { title: "CORS abierto" }), [
      { filePath: "src/a.ts", content: `res.setHeader("Access-Control-Allow-Origin", "*");\n` },
    ]),
    null
  );
  assert.equal(isExcludedPassiveSourcePath("node_modules/pkg/headers.ts"), true);
  assert.equal(isExcludedPassiveSourcePath("src/headers.test.ts"), true);
  assert.equal(isExcludedPassiveSourcePath(".env"), true);
  assert.equal(isExcludedPassiveSourcePath("tests/fixture/headers.ts"), true);
  assert.equal(isExcludedPassiveSourcePath("src/headers.ts"), false);
});

test("runSecurityScan attaches file:line to resolvable passive findings and keeps CORS unresolved", async () => {
  const fixture = await startPassiveSecurityFixture(path.dirname(CONFIG_PATH));
  const content = await readFile(CONFIG_PATH, "utf8");
  try {
    const result = await runSecurityScan({
      project: { id: 1, mode: "folder", baseUrl: fixture.url, slug: "passive-fixture" },
      files: [{ filePath: "security-config.js", content, route: "/" }],
      routes: [],
      modules: ["passive"],
      authorized: true,
    });
    assert.equal(result.status, "completed");
    const byRule = new Map(result.findings.map((finding) => [finding.evidence.rule, finding]));
    assert.equal(result.findings.length, 9);
    assert.equal(byRule.get("header:content-security-policy")?.filePath, "security-config.js");
    assert.ok((byRule.get("header:content-security-policy")?.line ?? 0) > 0);
    assert.equal(byRule.get("cookie:httponly")?.filePath, "security-config.js");
    assert.ok((byRule.get("cookie:httponly")?.line ?? 0) > 0);
    assert.equal(byRule.get("cors:wildcard")?.filePath ?? null, null);
    const attached = attachPassiveSources(result.findings, [
      { filePath: "security-config.js", content },
    ]);
    assert.equal(attached.find((f) => f.evidence.rule === "header:content-security-policy")?.evidence.sourcePattern, "headers-object");
    assert.equal(attached.find((f) => f.evidence.rule === "cors:wildcard")?.filePath ?? null, null);
  } finally {
    await fixture.close();
  }
});

test("buildLocalSecurityPatch delegates passive findings to the deterministic source edit", async () => {
  const content = await readFile(CONFIG_PATH, "utf8");
  const resolved = resolvePassiveSource(headerCsp, [{ filePath: "security-config.js", content }]);
  assert.ok(resolved);
  const patch = buildLocalSecurityPatch(
    {
      kind: "passive",
      title: headerCsp.title,
      filePath: resolved!.filePath,
      line: resolved!.line,
      evidence: headerCsp.evidence,
      remediation: headerCsp.remediation,
    },
    resolved!.filePath,
    content
  );
  assert.ok(patch);
  assert.equal(patch?.secretInvolved, false);
  assert.match(patch?.afterContent ?? "", /Content-Security-Policy/);
  assert.match(patch?.diff ?? "", /\+.*Content-Security-Policy/);
});
