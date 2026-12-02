import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

import { diffCapturedPngs } from "../src/lib/snapshot-renderer.ts";

/** A flat PNG with one filled band, so the two frames differ in a known area. */
async function writePng(file: string, bandHeight: number): Promise<void> {
  const width = 10;
  const height = 10;
  const raw = Buffer.alloc(width * height * 3, 255);
  for (let y = 0; y < bandHeight; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 3;
      raw[offset] = 0;
      raw[offset + 1] = 0;
      raw[offset + 2] = 0;
    }
  }
  await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

test("el diff de dos capturas reales cuenta solo los píxeles que cambiaron", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pixel-diff-"));
  const before = path.join(dir, "antes.png");
  const after = path.join(dir, "despues.png");
  try {
    await writePng(before, 0);
    await writePng(after, 5);

    const diff = await diffCapturedPngs(before, after);
    assert.ok(diff, "dos capturas comparables tienen que dar un número");
    // 10x10 with 5 rows changed: 50 of 100 pixels.
    assert.equal(diff.changedPixels, 50);
    assert.equal(diff.pixelDiffPercent, 50);

    const same = await diffCapturedPngs(before, before);
    assert.deepEqual(same, { changedPixels: 0, pixelDiffPercent: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sin la segunda captura o con tamaños distintos no se inventa un número", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pixel-diff-"));
  const small = path.join(dir, "small.png");
  const big = path.join(dir, "big.png");
  try {
    await writePng(small, 0);
    await sharp({ create: { width: 20, height: 10, channels: 3, background: { r: 255, g: 255, b: 255 } } })
      .png()
      .toFile(big);

    assert.equal(await diffCapturedPngs(small, null), null);
    assert.equal(await diffCapturedPngs(null, small), null);
    assert.equal(await diffCapturedPngs(small, path.join(dir, "no-existe.png")), null);
    assert.equal(await diffCapturedPngs(small, big), null, "tamaños distintos no son comparables");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
