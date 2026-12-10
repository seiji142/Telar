import { test } from "node:test";
import assert from "node:assert/strict";

import { patchFlowSchema, stepSchema } from "../src/lib/flow-payload.ts";
import { PROBE_KINDS, PROBE_SOURCES, SKIP_REASONS } from "../src/db/schema.ts";

/** A discovered step as the runner persists it after stages 1-2. */
const discovered = {
  id: "disc-text-clipped-clip",
  order: 3,
  action: "inspect",
  selector: ".clipped",
  selectorStrategy: "css",
  label: "Texto recortado: .clipped",
  value: "+120px",
  status: "ADVERTENCIA",
  durationMs: 12,
  origin: "discovered",
  probe: { kind: "text", source: "clipped-text" },
  probeEffect: "changed",
  errorMsg: "el texto no entra en su caja",
  measurement: {
    viewport: "desktop",
    overflowPx: 0,
    offenderSelector: ".clipped",
    offenderTag: null,
    seriousAxe: 0,
    tapTargetViolations: 0,
  },
};

test("un paso descubierto de la etapa 2 pasa la validación del PATCH", () => {
  // The route rejected this until the enums were derived from the schema arrays:
  // "Guardar y verificar" showed a red toast and nothing else.
  const parsed = stepSchema.safeParse(discovered);
  assert.equal(parsed.success, true, parsed.success ? "" : JSON.stringify(parsed.error.flatten()));
});

test("todos los motivos de omisión se aceptan", () => {
  // Derived from the same array the schema uses: a new reason cannot be accepted
  // by the type and rejected by the PATCH validator.
  for (const skipReason of SKIP_REASONS) {
    const parsed = stepSchema.safeParse({ ...discovered, status: "OMITIDO", skipReason });
    assert.equal(parsed.success, true, skipReason);
  }
});

test("todos los tipos y fuentes de probe se aceptan", () => {
  const kinds = PROBE_KINDS;
  const sources = PROBE_SOURCES;
  for (const kind of kinds) {
    for (const source of sources) {
      const parsed = stepSchema.safeParse({ ...discovered, probe: { kind, source } });
      assert.equal(parsed.success, true, `${kind}/${source}`);
    }
  }
});

test("un paso declarado sin probe sigue pasando", () => {
  const parsed = stepSchema.safeParse({ ...discovered, id: "s1", action: "goto", origin: "declared", status: "OK", probe: undefined });
  assert.equal(parsed.success, true);
});

test("una acción inventada se rechaza", () => {
  assert.equal(stepSchema.safeParse({ ...discovered, action: "teleport" }).success, false);
});

test("el PATCH completo acepta un flujo con pasos descubiertos", () => {
  const parsed = patchFlowSchema.safeParse({ name: "Fixture", route: "/", steps: [discovered], rerun: true });
  assert.equal(parsed.success, true, parsed.success ? "" : JSON.stringify(parsed.error.flatten()));
});
