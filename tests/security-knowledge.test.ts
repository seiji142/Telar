import { test } from "node:test";
import assert from "node:assert/strict";

import { SAST_RULES } from "../src/lib/security/sast-rules.ts";
import {
  DEFAULT_SECURITY_KNOWLEDGE,
  SECURITY_KNOWLEDGE_VERSION,
  defaultKnowledgeMap,
  hasDefaultKnowledge,
  knowledgeKeyForFinding,
  withKnowledge,
} from "../src/lib/security/knowledge.ts";
import type { SecurityFindingDraft } from "../src/db/schema.ts";

const PASSIVE_KEYS = [
  "header:content-security-policy",
  "header:x-content-type-options",
  "header:referrer-policy",
  "header:x-frame-options",
  "header:permissions-policy",
  "cookie:httponly",
  "cookie:samesite",
  "cookie:samesite-none",
  "cookie:secure",
  "cors:wildcard",
  "mixed-content",
];

function draft(overrides: Partial<SecurityFindingDraft> = {}): SecurityFindingDraft {
  return {
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "Hallazgo",
    rationale: "why",
    remediation: "how",
    filePath: "src/a.ts",
    line: 1,
    route: null,
    findingKey: "sast:stripe-secret-key:src/a.ts:abc",
    evidence: {},
    ...overrides,
  };
}

test("the versioned knowledge catalog covers every SAST rule, passive control and XSS finding", () => {
  assert.match(SECURITY_KNOWLEDGE_VERSION, /^\d{4}-\d{2}-\d{2}\.\d+$/);
  const keys = DEFAULT_SECURITY_KNOWLEDGE.map((entry) => entry.key);
  assert.equal(new Set(keys).size, keys.length, "catalog keys must be unique");
  for (const rule of SAST_RULES) {
    assert.equal(hasDefaultKnowledge(rule.id), true, `missing human explanation for SAST rule ${rule.id}`);
  }
  for (const key of PASSIVE_KEYS) {
    assert.equal(hasDefaultKnowledge(key), true, `missing human explanation for passive control ${key}`);
  }
  assert.equal(hasDefaultKnowledge("xss-reflected"), true);
  for (const entry of DEFAULT_SECURITY_KNOWLEDGE) {
    assert.ok(entry.label.length >= 4);
    assert.ok(entry.plainDescription.length >= 40, `${entry.key} explanation is too short`);
    assert.ok(entry.plainDescription.length <= 320, `${entry.key} explanation is too long`);
  }
});

test("knowledge keys come from evidence.rule/patternId and fall back to kind", () => {
  assert.equal(
    knowledgeKeyForFinding(draft({ evidence: { rule: "stripe-secret-key", patternId: "stripe-secret-key" } })),
    "stripe-secret-key"
  );
  assert.equal(
    knowledgeKeyForFinding(draft({ kind: "passive", evidence: { rule: "cookie:httponly" } })),
    "cookie:httponly"
  );
  assert.equal(
    knowledgeKeyForFinding(draft({ kind: "xss-reflected", evidence: {} })),
    "xss-reflected"
  );
  assert.equal(
    knowledgeKeyForFinding(draft({ evidence: { knowledgeKey: "custom-key" } })),
    "custom-key"
  );
});

test("withKnowledge attaches the DB description without mutating findings or dedupe keys", () => {
  const original = draft({
    evidence: { patternId: "stripe-secret-key", maskedValue: "sk_l…ef" },
  });
  const result = withKnowledge([original], defaultKnowledgeMap());
  assert.equal(result.length, 1);
  assert.notEqual(result[0], original);
  assert.equal(result[0].findingKey, original.findingKey);
  assert.equal(result[0].evidence.patternId, "stripe-secret-key");
  assert.equal(result[0].evidence.knowledgeKey, "stripe-secret-key");
  assert.match(String(result[0].evidence.plainDescription), /clave privada de pagos/i);
  assert.equal(original.evidence.plainDescription, undefined, "input draft must stay untouched");
});

test("an updated DB description overrides the default and unknown keys stay without invented text", () => {
  const stripe = draft({ evidence: { patternId: "stripe-secret-key" } });
  const unknown = draft({ evidence: { rule: "brand-new-rule" } });
  const result = withKnowledge([stripe, unknown], {
    "stripe-secret-key": "Texto editado en la tabla security_knowledge.",
  });
  assert.equal(result[0].evidence.plainDescription, "Texto editado en la tabla security_knowledge.");
  assert.equal(result[1].evidence.plainDescription, undefined);
  const blank = withKnowledge([stripe], { "stripe-secret-key": "   " });
  assert.equal(blank[0].evidence.plainDescription, undefined);
});
