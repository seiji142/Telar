import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AUTHORIZATION_REQUIRED_MESSAGE,
  SECURITY_FOLDER_ONLY_MESSAGE,
  SecurityBudget,
  checkLoopbackResolution,
  checkLoopbackWebSocketResolution,
  guardFolderProject,
  guardSecurityScan,
  isAllowedBrowserRequest,
  isCrossSiteRequest,
  isLoopbackHostname,
  resolveLoopbackRedirect,
  validateLoopbackUrl,
  websocketUrlToHttp,
} from "../src/lib/security/scope.ts";

test("loopback accepts only 127.0.0.1, localhost and ::1", () => {
  assert.equal(isLoopbackHostname("127.0.0.1"), true);
  assert.equal(isLoopbackHostname("localhost"), true);
  assert.equal(isLoopbackHostname("LOCALHOST."), true);
  assert.equal(isLoopbackHostname("[::1]"), true);
  assert.equal(isLoopbackHostname("::1"), true);
  assert.equal(isLoopbackHostname("127.0.0.2"), false);
  assert.equal(isLoopbackHostname("10.0.0.5"), false);
  assert.equal(isLoopbackHostname("192.168.1.10"), false);
  assert.equal(isLoopbackHostname("169.254.169.254"), false);
  assert.equal(isLoopbackHostname("example.com"), false);
});

test("validateLoopbackUrl rejects external hosts, credentials, file, data and javascript", () => {
  assert.equal(validateLoopbackUrl("http://127.0.0.1:3000/a?b=1").ok, true);
  assert.equal(validateLoopbackUrl("http://localhost:3312").ok, true);
  assert.equal(validateLoopbackUrl("http://[::1]:3312/").ok, true);
  for (const bad of [
    "http://example.com",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.0.5",
    "http://user:pass@127.0.0.1:3000",
    "file:///etc/passwd",
    "data:text/html,hi",
    "javascript:alert(1)",
    "ftp://127.0.0.1/file",
    "not a url",
  ]) {
    assert.equal(validateLoopbackUrl(bad).ok, false, `expected reject: ${bad}`);
  }
});

test("redirects are re-validated against loopback", () => {
  assert.equal(resolveLoopbackRedirect("http://127.0.0.1:3000/", "/login").ok, true);
  const external = resolveLoopbackRedirect("http://127.0.0.1:3000/", "http://example.com/steal");
  assert.equal(external.ok, false);
  const privateIp = resolveLoopbackRedirect("http://127.0.0.1:3000/", "http://10.0.0.1/");
  assert.equal(privateIp.ok, false);
  const protocol = resolveLoopbackRedirect("http://127.0.0.1:3000/", "file:///etc/passwd");
  assert.equal(protocol.ok, false);
  assert.equal(resolveLoopbackRedirect("http://127.0.0.1:3000/", "").ok, false);
});

test("resolved host validation blocks a localhost hijacked outside loopback", async () => {
  const okResolver = async () => [{ address: "127.0.0.1", family: 4 }];
  const badResolver = async () => [{ address: "203.0.113.10", family: 4 }];
  assert.equal((await checkLoopbackResolution("http://127.0.0.1:3312", badResolver)).ok, true);
  assert.equal((await checkLoopbackResolution("http://localhost:3312", okResolver)).ok, true);
  const bad = await checkLoopbackResolution("http://localhost:3312", badResolver);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.reason, /fuera de loopback/);
  const failed = await checkLoopbackResolution("http://localhost:3312", async () => {
    throw new Error("ENOTFOUND");
  });
  assert.equal(failed.ok, false);
});

test("WebSocket subresources are validated against loopback DNS too", async () => {
  assert.equal(websocketUrlToHttp("ws://127.0.0.1:3312/ws"), "http://127.0.0.1:3312/ws");
  assert.equal(websocketUrlToHttp("wss://localhost:3312/ws"), "https://localhost:3312/ws");
  assert.equal(websocketUrlToHttp("ftp://127.0.0.1/x"), null);
  assert.equal((await checkLoopbackWebSocketResolution("ws://127.0.0.1:3312/ws")).ok, true);
  const bad = await checkLoopbackWebSocketResolution("ws://localhost:3312/ws", async () => [
    { address: "203.0.113.10" },
  ]);
  assert.equal(bad.ok, false);
  const external = await checkLoopbackWebSocketResolution("wss://example.com/ws");
  assert.equal(external.ok, false);
});

test("cross-site browser requests are detected by Origin or Sec-Fetch-Site", () => {
  assert.equal(
    isCrossSiteRequest({
      requestUrl: "http://127.0.0.1:3110/api/security/patch-runs/1/apply",
      origin: "http://127.0.0.1:3110",
      secFetchSite: "same-origin",
    }),
    false
  );
  assert.equal(
    isCrossSiteRequest({
      requestUrl: "http://localhost:3110/api/security/patch-runs/1/apply",
      origin: "http://127.0.0.1:3110",
      host: "127.0.0.1:3110",
      secFetchSite: "same-origin",
    }),
    false
  );
  assert.equal(
    isCrossSiteRequest({
      requestUrl: "http://127.0.0.1:3110/api/x",
      origin: "http://evil.example",
      host: "127.0.0.1:3110",
    }),
    true
  );
  assert.equal(isCrossSiteRequest({ requestUrl: "http://127.0.0.1:3110/api/x" }), false);
  assert.equal(
    isCrossSiteRequest({
      requestUrl: "http://127.0.0.1:3110/api/x",
      origin: "http://evil.example",
    }),
    true
  );
  assert.equal(
    isCrossSiteRequest({
      requestUrl: "http://127.0.0.1:3110/api/x",
      secFetchSite: "cross-site",
    }),
    true
  );
  assert.equal(
    isCrossSiteRequest({
      requestUrl: "http://127.0.0.1:3110/api/x",
      secFetchSite: "same-site",
    }),
    true
  );
});

test("browser requests only continue in loopback", () => {
  assert.equal(isAllowedBrowserRequest("http://127.0.0.1:3312/app.js"), true);
  assert.equal(isAllowedBrowserRequest("http://localhost:3312/"), true);
  assert.equal(isAllowedBrowserRequest("http://example.com/pixel.png"), false);
  assert.equal(isAllowedBrowserRequest("https://169.254.169.254/"), false);
  assert.equal(isAllowedBrowserRequest("data:image/png;base64,AAAA"), false);
});

test("scan guard requires folder mode, explicit authorization and loopback", () => {
  const folder = guardSecurityScan({
    projectMode: "folder",
    baseUrl: "http://127.0.0.1:3312",
    authorized: true,
    modules: ["sast", "passive", "xss"],
  });
  assert.equal(folder.ok, true);
  if (folder.ok) assert.deepEqual(folder.modules, ["sast", "passive", "xss"]);

  const urlMode = guardSecurityScan({
    projectMode: "url",
    baseUrl: "http://127.0.0.1:3312",
    authorized: true,
  });
  assert.equal(urlMode.ok, false);
  if (!urlMode.ok) {
    assert.equal(urlMode.code, "url-mode");
    assert.equal(urlMode.error, SECURITY_FOLDER_ONLY_MESSAGE);
  }

  const unauthorized = guardSecurityScan({
    projectMode: "folder",
    baseUrl: "http://127.0.0.1:3312",
    authorized: false,
  });
  assert.equal(unauthorized.ok, false);
  if (!unauthorized.ok) {
    assert.equal(unauthorized.code, "unauthorized");
    assert.equal(unauthorized.error, AUTHORIZATION_REQUIRED_MESSAGE);
  }

  const external = guardSecurityScan({
    projectMode: "folder",
    baseUrl: "http://example.com",
    authorized: true,
  });
  assert.equal(external.ok, false);
  if (!external.ok) assert.equal(external.code, "non-loopback");

  const badModule = guardSecurityScan({
    projectMode: "folder",
    baseUrl: "http://127.0.0.1:3312",
    authorized: true,
    modules: ["sqli" as unknown as "sast"],
  });
  assert.equal(badModule.ok, false);
  if (!badModule.ok) assert.equal(badModule.code, "invalid-modules");

  const emptyModules = guardSecurityScan({
    projectMode: "folder",
    baseUrl: "http://127.0.0.1:3312",
    authorized: true,
    modules: [],
  });
  assert.equal(emptyModules.ok, false);
  if (!emptyModules.ok) assert.equal(emptyModules.code, "invalid-modules");
});

test("folder guard rejects URL projects and missing projects", () => {
  const url = guardFolderProject({ mode: "url" });
  assert.equal(url.ok, false);
  if (!url.ok) assert.equal(url.status, 400);
  const folder = guardFolderProject({ mode: "folder" });
  assert.equal(folder.ok, true);
  const missing = guardFolderProject(null);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 404);
});

test("budget enforces max requests and elapsed time", () => {
  let now = 1000;
  const budget = new SecurityBudget({ maxRequests: 3, maxDurationMs: 5000 }, () => now);
  assert.equal(budget.consume(), true);
  assert.equal(budget.consume(), true);
  assert.equal(budget.consume(), true);
  assert.deepEqual(budget.canRequest(), { ok: false, reason: "requests" });
  const timed = new SecurityBudget({ maxRequests: 10, maxDurationMs: 100 }, () => now);
  assert.equal(timed.consume(), true);
  now += 150;
  assert.deepEqual(timed.canRequest(), { ok: false, reason: "time" });
});

test("budget stops the active module on consecutive or majority 5xx", () => {
  const consecutive = new SecurityBudget({ maxRequests: 20, maxConsecutive5xx: 3 });
  consecutive.consume();
  consecutive.recordStatus(200);
  consecutive.consume();
  consecutive.recordStatus(503);
  consecutive.consume();
  consecutive.recordStatus(500);
  consecutive.consume();
  assert.equal(consecutive.canRequest().ok, true);
  consecutive.recordStatus(502);
  assert.deepEqual(consecutive.canRequest(), { ok: false, reason: "5xx" });

  const majority = new SecurityBudget({
    maxRequests: 20,
    maxConsecutive5xx: 10,
    fiveXxMinRequests: 4,
    fiveXxRateThreshold: 0.5,
  });
  for (const status of [500, 503, 200, 500]) {
    majority.consume();
    majority.recordStatus(status);
  }
  assert.deepEqual(majority.canRequest(), { ok: false, reason: "5xx" });
});

test("blocked requests are recorded with a bounded list", () => {
  const budget = new SecurityBudget();
  budget.recordBlocked("http://example.com/a");
  budget.recordBlocked("http://example.com/b");
  assert.deepEqual(budget.blockedRequests, ["http://example.com/a", "http://example.com/b"]);
});
