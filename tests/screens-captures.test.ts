import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { isCaptureId, repairCaptureFileName, screenFileName, snapshotCandidates } from "../src/lib/screens.ts";

test("un código de flujo con separadores no escapa de la carpeta de capturas", () => {
  assert.equal(repairCaptureFileName("../evil", "abc123", "fin", "mobile"), "evil-fin-reparacion-abc123.png");
  // El separador del sistema: `path.basename` en Linux no trata la barra
  // invertida como separador, y ahí es un nombre de archivo válido.
  const nested = ["a", "b"].join(path.sep);
  assert.equal(repairCaptureFileName(nested, "abc123", "fin", "mobile"), "b-fin-reparacion-abc123.png");
});

test("la captura de una reparación lleva su id y el viewport", () => {
  assert.equal(repairCaptureFileName("FLW-03", "abc123", "fin", "mobile"), "flw-03-fin-reparacion-abc123.png");
  assert.equal(repairCaptureFileName("FLW-03", "abc123", "inicio", "desktop"), "flw-03-inicio-reparacion-abc123-desktop.png");
});

test("dos corridas distintas no comparten nombre de captura", () => {
  const a = repairCaptureFileName("FLW-03", "aaa111", "fin", "mobile");
  const b = repairCaptureFileName("FLW-03", "bbb222", "fin", "mobile");
  assert.notEqual(a, b);
  // Y no pisan el par vivo del flujo.
  assert.notEqual(a, screenFileName("FLW-03", "fin", "mobile"));
});

test("un id de captura que no es seguro no se usa", () => {
  for (const value of ["", "../x", "a", "a".repeat(17), "ABC123", "abc 123", null, undefined]) {
    assert.equal(isCaptureId(value as string | null | undefined), false, `debería rechazar ${JSON.stringify(value)}`);
  }
  assert.equal(isCaptureId("m3k9x2ab"), true);
});

test("con id, la captura congelada gana y el archivo vivo queda de respaldo", () => {
  const candidates = snapshotCandidates({ flowCode: "FLW-03", phase: "fin", viewport: "mobile", captureId: "abc123" });
  assert.deepEqual(candidates, ["flw-03-fin-reparacion-abc123.png", "flw-03-fin.png"]);
});

test("sin id válido se sirve el archivo vivo, como siempre", () => {
  for (const captureId of [null, undefined, "", "../evil"]) {
    assert.deepEqual(snapshotCandidates({ flowCode: "FLW-03", phase: "inicio", viewport: "desktop", captureId }), [
      "flw-03-inicio-desktop.png",
    ]);
  }
});

test("desktop y mobile no se pisan entre sí", () => {
  const mobile = snapshotCandidates({ flowCode: "FLW-03", phase: "fin", viewport: "mobile", captureId: "abc123" });
  const desktop = snapshotCandidates({ flowCode: "FLW-03", phase: "fin", viewport: "desktop", captureId: "abc123" });
  assert.notEqual(mobile[0], desktop[0]);
});
