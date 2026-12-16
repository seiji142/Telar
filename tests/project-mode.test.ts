import { test } from "node:test";
import assert from "node:assert/strict";

import { isUrlProject, URL_ONLY_DIAGNOSIS_MESSAGE } from "../src/lib/project-mode.ts";

test("un proyecto de URL externa se reconoce por su modo", () => {
  assert.equal(isUrlProject({ mode: "url" }), true);
  assert.equal(isUrlProject({ mode: "folder" }), false);
});

test("sin proyecto no se asume modo URL", () => {
  assert.equal(isUrlProject(null), false);
  assert.equal(isUrlProject(undefined), false);
});

test("el mensaje de solo diagnóstico explica por qué se rechaza", () => {
  assert.match(URL_ONLY_DIAGNOSIS_MESSAGE, /solo diagnóstico/i);
  assert.match(URL_ONLY_DIAGNOSIS_MESSAGE, /parche/i);
});
