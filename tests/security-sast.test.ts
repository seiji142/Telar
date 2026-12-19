import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { scanSast } from "../src/lib/security/scan-sast.ts";
import { maskSecret } from "../src/lib/security/sast-rules.ts";
import {
  buildLocalSecurityPatch,
  generateSecurityPatch,
  redactSecretsInText,
} from "../src/lib/security/patch.ts";

const SECRET = "sk_live_FAKE1234567ef";

test("SAST detects a hardcoded Stripe secret and masks it", () => {
  const findings = scanSast([
    {
      filePath: "app/search/page.ts",
      content: `export const STRIPE_KEY = "${SECRET}";\n`,
    },
  ]);
  const secret = findings.find((f) => f.kind === "sast-secret");
  assert.ok(secret, "expected secret finding");
  assert.equal(secret.filePath, "app/search/page.ts");
  assert.equal(secret.line, 1);
  assert.equal(secret.severity, "critico");
  assert.equal(secret.confidence, "alta");
  assert.match(secret.findingKey, /^sast:stripe-secret-key:app\/search\/page\.ts:[a-z0-9]+$/);
  const shifted = scanSast([
    {
      filePath: "app/search/page.ts",
      content: `// header\n\nexport const STRIPE_KEY = "${SECRET}";\n`,
    },
  ]);
  const shiftedSecret = shifted.find((f) => f.kind === "sast-secret");
  assert.ok(shiftedSecret);
  assert.equal(shiftedSecret.line, 3);
  assert.equal(
    shiftedSecret.findingKey,
    secret.findingKey,
    "finding identity survives a line shift after an unrelated patch"
  );
  assert.ok(secret.evidence.maskedValue);
  assert.notEqual(secret.evidence.maskedValue, SECRET);
  assert.equal(secret.evidence.maskedValue, maskSecret(SECRET));
  const serialized = JSON.stringify(findings);
  assert.equal(serialized.includes(SECRET), false, "full secret must never leak into findings");
});

test("SAST detects generic secret assignments, AWS keys and PEM keys", () => {
  const findings = scanSast([
    {
      filePath: "src/config.ts",
      content: [
        `const password = "super-secret-password";`,
        `const aws = "AKIAIOSFODNN7EXAMPLE";`,
        `// const token = "ghp_${"a".repeat(30)}";`,
        `const placeholder = "example";`,
        `const envKey = process.env.API_KEY;`,
      ].join("\n"),
    },
  ]);
  const keys = findings.map((finding) => `${finding.evidence.patternId}@${finding.line}`);
  assert.ok(keys.includes("generic-secret-assignment@1"));
  assert.ok(keys.includes("aws-access-key@2"));
  assert.equal(keys.some((key) => key.startsWith("github-token@3")), false, "comment lines are ignored");
  assert.equal(keys.some((key) => key.includes("@4")), false, "excluded placeholder is ignored");
  assert.equal(keys.some((key) => key.includes("@5")), false, "process.env is ignored");
});

test("SAST high-signal insecure patterns are reported", () => {
  const findings = scanSast([
    {
      filePath: "src/sink.ts",
      content: [
        `export function run(input: string) { return eval(input); }`,
        `const fn = new Function("return 1");`,
        `element.innerHTML = value;`,
        `return <div dangerouslySetInnerHTML={{ __html: html }} />;`,
      ].join("\n"),
    },
  ]);
  const patterns = findings.map((finding) => finding.evidence.patternId);
  assert.ok(patterns.includes("eval-usage"));
  assert.ok(patterns.includes("new-function"));
  assert.ok(patterns.includes("inner-html-assignment"));
  assert.ok(patterns.includes("dangerously-set-inner-html"));
  assert.equal(findings.find((f) => f.evidence.patternId === "eval-usage")?.line, 1);
});

test("SAST skips env files, node_modules, locks and comment lines", () => {
  const findings = scanSast([
    { filePath: ".env", content: `API_KEY="${SECRET}"` },
    { filePath: ".env.local", content: `API_KEY="${SECRET}"` },
    { filePath: "node_modules/pkg/index.js", content: `const token = "${SECRET}";` },
    { filePath: "package-lock.json", content: `"token": "${SECRET}"` },
    { filePath: "src/ok.ts", content: `// eval("ignored")\n/* .innerHTML = x */` },
  ]);
  assert.deepEqual(findings, []);
});

test("SAST reports nothing on the healthy fixture and finds issues on the vulnerable one", async () => {
  const vulnerableDir = path.join(process.cwd(), "tests", "fixtures", "security-vulnerable");
  const healthyDir = path.join(process.cwd(), "tests", "fixtures", "security-healthy");
  const vulnerable = await readFile(path.join(vulnerableDir, "app", "search", "page.ts"), "utf8");
  const healthy = await readFile(path.join(healthyDir, "app", "search", "page.ts"), "utf8");
  const vulnerableFindings = scanSast([{ filePath: "app/search/page.ts", content: vulnerable }]);
  assert.ok(vulnerableFindings.some((finding) => finding.kind === "sast-secret"));
  assert.ok(vulnerableFindings.some((finding) => finding.evidence.patternId === "inner-html-assignment"));
  const healthyFindings = scanSast([{ filePath: "app/search/page.ts", content: healthy }]);
  assert.deepEqual(healthyFindings, []);
});

test("maskSecret and redactSecretsInText never keep the full literal", () => {
  assert.equal(maskSecret("short"), "****");
  assert.equal(maskSecret(SECRET), "sk_l…ef");
  const redacted = redactSecretsInText(`const x = "${SECRET}";`);
  assert.equal(redacted.includes(SECRET), false);
});

test("PEM private keys are redacted as a full block and never partially patched", async () => {
  const body = "MIIEowIBAAKCAQEA7bq9fakeBodyLineOne\nMIIEowIBAAKCAQEA7bq9fakeBodyLineTwo";
  const pem = `-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----`;
  const redacted = redactSecretsInText(`const key = \`${pem}\`;\n`);
  assert.equal(redacted.includes("fakeBodyLineOne"), false);
  assert.equal(redacted.includes("fakeBodyLineTwo"), false);
  const content = `export const KEY = \`${pem}\`;\n`;
  const local = buildLocalSecurityPatch(
    {
      kind: "sast-secret",
      title: "Clave privada PEM",
      filePath: "src/key.ts",
      line: 1,
      evidence: { patternId: "private-key-pem" },
      remediation: "mover a env",
    },
    "src/key.ts",
    content
  );
  assert.equal(local, null, "a multi-line PEM must never receive a header-only patch");
  const generated = await generateSecurityPatch({
    finding: {
      kind: "sast-secret",
      title: "Clave privada PEM",
      rationale: "x",
      remediation: "y",
      filePath: "src/key.ts",
      line: 1,
      evidence: { patternId: "private-key-pem" },
    },
    filePath: "src/key.ts",
    content,
    groqApiKey: "test-key",
  });
  assert.equal(generated.candidate, null);
  assert.equal(JSON.stringify(generated).includes("fakeBodyLineOne"), false);
});

test("generic secret assignments patch without breaking const or object syntax", () => {
  const asConst = buildLocalSecurityPatch(
    {
      kind: "sast-secret",
      title: "Secreto",
      filePath: "src/a.ts",
      line: 1,
      evidence: { patternId: "generic-secret-assignment" },
      remediation: "env",
    },
    "src/a.ts",
    `const password = "super-secret-password";\n`
  );
  assert.ok(asConst);
  assert.equal(asConst?.afterContent, `const password = process.env.PASSWORD;\n`);
  const asProperty = buildLocalSecurityPatch(
    {
      kind: "sast-secret",
      title: "Secreto",
      filePath: "src/a.ts",
      line: 1,
      evidence: { patternId: "generic-secret-assignment" },
      remediation: "env",
    },
    "src/a.ts",
    `const cfg = { apiKey: "super-secret-password" };\n`
  );
  assert.ok(asProperty);
  assert.equal(asProperty?.afterContent, `const cfg = { apiKey: process.env.API_KEY };\n`);
});
