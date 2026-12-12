import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { resolveBrowser } from "../src/lib/browser.ts";
import { removeTempDir } from "./temp.ts";

const ENV_VARIABLES = [
  "QA_BROWSER_PATH",
  "CHROME_HEADLESS_SHELL",
  "PLAYWRIGHT_CHROMIUM_EXECUTABLE",
] as const;

const BINARY = "chrome-headless-shell";

/**
 * Isolates PATH in a temp directory and clears the env overrides, so the result
 * depends on the files the test created and not on this machine.
 */
function withIsolatedPath<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), "browser-resolve-"));
  const saved: Record<string, string | undefined> = { PATH: process.env.PATH };
  for (const name of ENV_VARIABLES) saved[name] = process.env[name];
  try {
    process.env.PATH = dir;
    for (const name of ENV_VARIABLES) delete process.env[name];
    return body(dir);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    removeTempDir(dir);
  }
}

test("un directorio del PATH con el nombre del binario no se resuelve como ejecutable", () => {
  const { resolved, folder } = withIsolatedPath((dir) => {
    const folder = path.join(dir, BINARY);
    mkdirSync(folder);
    return { resolved: resolveBrowser(), folder };
  });

  // On this machine the Chrome for Testing layout keeps the .exe inside a
  // folder with that name: returning the folder made Playwright fail to spawn.
  assert.notEqual(resolved?.executablePath, folder);
  assert.notEqual(resolved?.source, "PATH");
});

test("con el directorio y el .exe en el mismo PATH gana el archivo", () => {
  const { resolved, exe } = withIsolatedPath((dir) => {
    mkdirSync(path.join(dir, BINARY));
    const exe = path.join(dir, `${BINARY}.exe`);
    writeFileSync(exe, "");
    return { resolved: resolveBrowser(), exe };
  });

  assert.deepEqual(resolved, { executablePath: exe, source: "PATH" });
});

test("QA_BROWSER_PATH que apunta a un directorio se rechaza", () => {
  const { resolved, folder } = withIsolatedPath((dir) => {
    const folder = path.join(dir, BINARY);
    mkdirSync(folder);
    process.env.QA_BROWSER_PATH = folder;
    return { resolved: resolveBrowser(), folder };
  });

  assert.notEqual(resolved?.executablePath, folder);
  assert.notEqual(resolved?.source, "env:QA_BROWSER_PATH");
});

test("QA_BROWSER_PATH que apunta a un archivo sigue ganando", () => {
  const { resolved, exe } = withIsolatedPath((dir) => {
    const exe = path.join(dir, `${BINARY}.exe`);
    writeFileSync(exe, "");
    process.env.QA_BROWSER_PATH = exe;
    return { resolved: resolveBrowser(), exe };
  });

  assert.deepEqual(resolved, { executablePath: exe, source: "env:QA_BROWSER_PATH" });
});
