import { test } from "node:test";
import assert from "node:assert/strict";

import {
  findActiveProposedRun,
  moduleOfKind,
  newCriticalOrHigh,
  planFindingMerge,
  reopenedFindingKeys,
  targetFindingResolved,
} from "../src/lib/security/dedupe.ts";
import type { SecurityFindingDraft } from "../src/db/schema.ts";

function draft(key: string, extra: Partial<SecurityFindingDraft> = {}): SecurityFindingDraft {
  return {
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "Secret",
    rationale: "why",
    remediation: "how",
    filePath: "src/a.ts",
    line: 1,
    route: null,
    findingKey: key,
    evidence: {},
    ...extra,
  };
}

test("merge plan inserts new keys, refreshes pending rows and never resurrects dismissed ones", () => {
  const existing = [
    { id: 1, findingKey: "a", kind: "sast-secret", status: "pending" },
    { id: 2, findingKey: "b", kind: "sast-secret", status: "dismissed" },
    { id: 3, findingKey: "c", kind: "passive", status: "patched" },
  ];
  const plan = planFindingMerge(
    existing,
    [draft("a"), draft("b"), draft("c"), draft("d", { kind: "xss-reflected" })],
    { sast: "ok", passive: "ok", xss: "ok" }
  );
  assert.deepEqual(plan.inserts.map((item) => item.findingKey), ["d"]);
  assert.deepEqual(plan.updates.map((item) => item.id), [1]);
  assert.equal(plan.unchanged, 2);
  assert.deepEqual(plan.resolveIds, []);
});

test("pending rows absent from a completed module become resolved", () => {
  const existing = [
    { id: 1, findingKey: "sast-old", kind: "sast-secret", status: "pending" },
    { id: 2, findingKey: "xss-old", kind: "xss-reflected", status: "pending" },
    { id: 3, findingKey: "passive-old", kind: "passive", status: "dismissed" },
  ];
  const plan = planFindingMerge(existing, [], { sast: "ok", xss: "skipped", passive: "ok" });
  assert.deepEqual(plan.resolveIds, [1]);
});

test("new critical/high comparison ignores existing keys and lower severities", () => {
  const previous = new Set(["known-high"]);
  const fresh = newCriticalOrHigh(
    [
      { findingKey: "known-high", severity: "alto", title: "old" },
      { findingKey: "new-critical", severity: "critico", title: "new crit" },
      { findingKey: "new-low", severity: "bajo", title: "low" },
    ],
    previous
  );
  assert.deepEqual(
    fresh.map((item) => item.findingKey),
    ["new-critical"]
  );
});

test("target resolution checks presence by stable key", () => {
  assert.equal(targetFindingResolved("x", [{ findingKey: "x" }]), false);
  assert.equal(targetFindingResolved("x", [{ findingKey: "y" }]), true);
});

test("rollback reopens only findings measured again that were resolved or patched", () => {
  const reopened = reopenedFindingKeys(
    [{ findingKey: "csp" }, { findingKey: "xfo" }, { findingKey: "new" }],
    [
      { findingKey: "csp", status: "patched" },
      { findingKey: "xfo", status: "resolved" },
      { findingKey: "new", status: "pending" },
      { findingKey: "dismissed", status: "dismissed" },
      { findingKey: "other", status: "resolved" },
    ]
  );
  assert.deepEqual(reopened.sort(), ["csp", "xfo"]);
});

test("one active proposed run is reused per finding; newer proposed wins", () => {
  const runs = [
    { id: 1, findingId: 7, status: "reverted" },
    { id: 2, findingId: 7, status: "proposed" },
    { id: 3, findingId: 7, status: "proposed" },
    { id: 4, findingId: 7, status: "applied" },
    { id: 5, findingId: 8, status: "proposed" },
  ];
  assert.equal(findActiveProposedRun(runs, 7)?.id, 3);
  assert.equal(findActiveProposedRun(runs, 8)?.id, 5);
  assert.equal(findActiveProposedRun(runs, 9), null);
  assert.equal(
    findActiveProposedRun(
      [
        { id: 10, findingId: 7, status: "reverted" },
        { id: 11, findingId: 7, status: "failed" },
      ],
      7
    ),
    null
  );
});

test("moduleOfKind maps persisted kinds to modules", () => {
  assert.equal(moduleOfKind("sast-secret"), "sast");
  assert.equal(moduleOfKind("passive"), "passive");
  assert.equal(moduleOfKind("xss-reflected"), "xss");
  assert.equal(moduleOfKind("other"), null);
});
