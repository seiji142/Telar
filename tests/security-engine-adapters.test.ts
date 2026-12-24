import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { parseOsvOutput } from "../src/lib/security/engines/osv.ts";
import { parseNpmAuditOutput } from "../src/lib/security/engines/npm-audit.ts";
import { parseSemgrepOutput } from "../src/lib/security/engines/semgrep.ts";
import { parseGitleaksOutput } from "../src/lib/security/engines/gitleaks.ts";
import { parseZapBaselineOutput } from "../src/lib/security/engines/zap.ts";
import { SECURITY_DEPS_CODE, SECURITY_ENGINE_CODE, normalizeEnginePath } from "../src/lib/security/engines/shared.ts";

const fixtures = path.join(process.cwd(), "tests", "fixtures", "engines");
const root = path.join(process.cwd(), "tests", "fixtures");

function fixture(name: string): string {
  return readFileSync(path.join(fixtures, name), "utf8");
}

test("OSV adapter normalizes vulnerabilities, severities and stable dependency keys", () => {
  const findings = parseOsvOutput(fixture("osv-vulnerable.json"), { engineVersion: "2.8.1" });
  assert.equal(findings.length, 2);
  const lodash = findings.find((finding) => finding.evidence.advisoryId === "GHSA-35jh-r3h4-6jhm");
  assert.ok(lodash);
  assert.equal(lodash?.code, SECURITY_DEPS_CODE);
  assert.equal(lodash?.kind, "deps-vulnerability");
  assert.equal(lodash?.severity, "alto");
  assert.equal(lodash?.findingKey, "deps:npm:lodash@4.17.20:ghsa-35jh-r3h4-6jhm");
  assert.equal(lodash?.filePath, null);
  assert.equal(lodash?.line, null);
  assert.equal(lodash?.evidence.packageName, "lodash");
  assert.equal(lodash?.evidence.packageVersion, "4.17.20");
  assert.equal(lodash?.evidence.fixedVersion, "4.17.21");
  assert.equal(lodash?.evidence.engine, "osv-scanner");
  assert.equal(lodash?.evidence.engineVersion, "2.8.1");
  assert.deepEqual(lodash?.evidence.aliases, ["CVE-2021-23337"]);
  assert.equal(findings.find((finding) => finding.evidence.advisoryId === "GHSA-critical-lodash")?.severity, "critico");
  const cvss = parseOsvOutput(
    JSON.stringify({
      results: [
        {
          packages: [
            {
              package: { name: "pkg-cvss", version: "1.0.0", ecosystem: "npm" },
              vulnerabilities: [
                {
                  id: "GHSA-cvss-vector",
                  summary: "CVSS vector only",
                  severity: [
                    {
                      type: "CVSS_V3",
                      score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }),
    { engineVersion: "2.8.1" }
  );
  assert.equal(cvss[0]?.severity, "critico", "CVSS 3.1 9.8 is critical");
  assert.deepEqual(parseOsvOutput(fixture("osv-healthy.json")), []);
  assert.throws(() => parseOsvOutput("not json"), /OSV-Scanner/);
  assert.throws(() => parseOsvOutput("{}"), /results/);
});

test("npm audit adapter maps npm severities and parses fallback transitive vias", () => {
  const findings = parseNpmAuditOutput(fixture("npm-audit-vulnerable.json"), { engineVersion: "12.2.1" });
  assert.equal(findings.length, 4);
  const lodash = findings.find((finding) => finding.evidence.packageName === "lodash");
  assert.ok(lodash);
  assert.equal(lodash?.severity, "alto");
  assert.equal(lodash?.findingKey, "deps:npm:lodash@<=4.17.20:ghsa-35jh-r3h4-6jhm");
  assert.equal(lodash?.evidence.fixedVersion, "4.17.21");
  assert.equal(lodash?.evidence.engine, "npm-audit");
  assert.equal(findings.find((finding) => finding.evidence.packageName === "minimist")?.severity, "medio");
  assert.equal(findings.find((finding) => finding.evidence.packageName === "y18n")?.severity, "bajo");
  assert.equal(findings.find((finding) => finding.evidence.packageName === "critical-pkg")?.severity, "critico");
  const again = parseNpmAuditOutput(fixture("npm-audit-vulnerable.json"));
  assert.deepEqual(
    findings.map((finding) => finding.findingKey),
    again.map((finding) => finding.findingKey)
  );
  assert.deepEqual(parseNpmAuditOutput(fixture("npm-audit-healthy.json")), []);
  assert.throws(() => parseNpmAuditOutput('{"vulnerabilities":[]}'), /vulnerabilities/);
});

test("Semgrep adapter keeps only in-project files, maps severities and redacts messages", () => {
  const findings = parseSemgrepOutput(fixture("semgrep-results.json"), {
    rootPath: root,
    engineVersion: "1.190.0",
    maxFindings: 20,
  });
  assert.equal(findings.length, 2);
  const first = findings.find((finding) => finding.evidence.rule === "telar.eval-usage");
  assert.ok(first);
  assert.equal(first?.kind, "engine-sast");
  assert.equal(first?.code, SECURITY_ENGINE_CODE);
  assert.equal(first?.severity, "alto");
  assert.equal(first?.confidence, "alta");
  assert.equal(first?.filePath, "app/search/page.ts");
  assert.equal(first?.line, 4);
  assert.match(first?.findingKey ?? "", /^engine:semgrep:telar\.eval-usage:/);
  const second = findings.find((finding) => finding.evidence.rule === "telar.inner-html-assignment");
  assert.equal(second?.severity, "medio");
  const capped = parseSemgrepOutput(fixture("semgrep-results.json"), {
    rootPath: root,
    engineVersion: "1.190.0",
    maxFindings: 1,
  });
  assert.equal(capped.length, 1);
  const inline = JSON.stringify({
    results: [
      {
        check_id: "secret-message",
        path: "src/auth.ts",
        start: { line: 2 },
        extra: {
          message: "token = \"sk_live_FAKE1234567ef\"",
          severity: "ERROR",
          lines: "const token = \"sk_live_FAKE1234567ef\";",
        },
      },
    ],
  });
  const redacted = parseSemgrepOutput(inline, { rootPath: process.cwd(), engineVersion: "1.190.0" });
  assert.equal(redacted.length, 1);
  assert.equal(JSON.stringify(redacted).includes("sk_live_FAKE1234567ef"), false);
  assert.ok(redacted[0]?.evidence.snippet);
  const prefixed = parseSemgrepOutput(
    JSON.stringify({
      results: [
        {
          check_id: "C.Users.dev.resources.security.telar.eval-usage",
          path: "src/auth.ts",
          start: { line: 1 },
          extra: { message: "eval", severity: "ERROR", lines: "eval(x)" },
        },
      ],
    }),
    { rootPath: process.cwd(), engineVersion: "1.190.0" }
  );
  assert.equal(prefixed[0]?.evidence.rule, "telar.eval-usage", "local rule prefix is normalized");
});

test("gitleaks adapter never persists raw secrets and drops paths outside the project", () => {
  const findings = parseGitleaksOutput(fixture("gitleaks-results.json"), {
    rootPath: root,
    engineVersion: "8.30.1",
  });
  assert.equal(findings.length, 2);
  const serialized = JSON.stringify(findings);
  assert.equal(serialized.includes("qa-test-secret-not-real-7f3a"), false);
  assert.equal(serialized.includes("qa-test-token-alpha-9c2f"), false);
  const first = findings.find((finding) => finding.evidence.rule === "generic-api-key");
  assert.ok(first);
  assert.equal(first?.kind, "engine-secret");
  assert.equal(first?.code, SECURITY_ENGINE_CODE);
  assert.equal(first?.severity, "alto");
  assert.equal(first?.line, 3);
  assert.match(String(first?.evidence.maskedValue), /^qa-t…3a$/);
  assert.match(first?.findingKey ?? "", /^engine:gitleaks:generic-api-key:/);
  assert.throws(() => parseGitleaksOutput('{"not":"an array"}'), /gitleaks/);
});

test("ZAP baseline adapter only keeps loopback instances, maps risk and omits informational", () => {
  const findings = parseZapBaselineOutput(fixture("zap-report.json"), { engineVersion: "2.17.1" });
  assert.equal(findings.length, 2);
  const serialized = JSON.stringify(findings);
  assert.equal(serialized.includes("example.com"), false);
  const medium = findings.find((finding) => finding.evidence.pluginId === "10020");
  assert.ok(medium);
  assert.equal(medium?.kind, "engine-zap");
  assert.equal(medium?.code, SECURITY_ENGINE_CODE);
  assert.equal(medium?.severity, "medio");
  assert.equal(medium?.route, "/");
  assert.equal(medium?.filePath, null);
  assert.equal(medium?.findingKey, "engine:zap:10020:/:GET:");
  assert.equal(medium?.evidence.engine, "zap-baseline");
  const low = findings.find((finding) => finding.evidence.pluginId === "10021");
  assert.equal(low?.severity, "bajo");
  assert.equal(low?.route, "/search");
  assert.equal(findings.some((finding) => finding.evidence.pluginId === "10099"), false);
  assert.throws(() => parseZapBaselineOutput('{"site":"bad"}'), /site/);
});

test("engine path normalization rejects escapes, excluded dirs and missing roots", () => {
  assert.equal(normalizeEnginePath("../outside.ts", process.cwd()), null);
  assert.equal(normalizeEnginePath("node_modules/pkg/index.js", process.cwd()), null);
  assert.equal(normalizeEnginePath(".env", process.cwd()), null);
  assert.equal(normalizeEnginePath("src/app.ts", undefined), null);
  assert.equal(normalizeEnginePath("src/app.ts", process.cwd()), "src/app.ts");
});
