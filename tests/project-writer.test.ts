import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ProjectWriteError, writeProjectFile } from "../src/lib/project-writer.ts";

async function tempDir(prefix: string): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

test("escribe dentro del proyecto y normaliza CRLF a LF", async () => {
  const root = await tempDir("telar-writer-");
  try {
    const target = await writeProjectFile(root, "src/a.ts", "uno\r\ndos\r\n");
    assert.equal(await readFile(target, "utf8"), "uno\ndos\n");
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("rechaza rutas absolutas y con ..", async () => {
  const root = await tempDir("telar-writer-");
  try {
    await assert.rejects(() => writeProjectFile(root, "../fuera.ts", "x"), ProjectWriteError);
    await assert.rejects(() => writeProjectFile(root, path.join(root, "abs.ts"), "x"), ProjectWriteError);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("rechaza escribir a través de una carpeta enlazada afuera", async () => {
  const root = await tempDir("telar-writer-");
  const outside = await tempDir("telar-writer-fuera-");
  try {
    await mkdir(path.join(root, "src"), { recursive: true });
    // Un junction no pide privilegios en Windows; en el resto es un link común.
    await symlink(outside, path.join(root, "src", "linked"), process.platform === "win32" ? "junction" : "dir");

    await assert.rejects(() => writeProjectFile(root, "src/linked/pwn.ts", "x"), ProjectWriteError);
    await assert.rejects(() => readFile(path.join(outside, "pwn.ts"), "utf8"), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
    await rm(outside, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("rechaza escribir sobre un archivo que es un enlace simbólico", async (t) => {
  const root = await tempDir("telar-writer-");
  const outside = await tempDir("telar-writer-fuera-");
  try {
    const victim = path.join(outside, "victim.ts");
    await writeFile(victim, "original");
    try {
      await symlink(victim, path.join(root, "link.ts"), "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        t.skip("Windows sin permiso para crear symlinks de archivo");
        return;
      }
      throw error;
    }

    await assert.rejects(() => writeProjectFile(root, "link.ts", "pisado"), ProjectWriteError);
    assert.equal(await readFile(victim, "utf8"), "original");
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
    await rm(outside, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("un archivo nuevo en una subcarpeta normal se escribe", async () => {
  const root = await tempDir("telar-writer-");
  try {
    const target = await writeProjectFile(root, "componentes/nuevo/box.tsx", "export const x = 1;\n");
    assert.equal(await readFile(target, "utf8"), "export const x = 1;\n");
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
