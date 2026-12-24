import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

interface CatalogTarget {
  slug: string;
  name: string;
  root: string;
  baseUrl: string;
  framework: string;
  healthPath?: string;
  healthTimeoutSec?: number;
  ephemeral?: boolean;
  linkTypescript?: boolean;
  serve?: {
    program: string;
    cwd?: string;
    args: string[];
    port?: number;
  };
  setup?: {
    from: string;
    gitInit?: boolean;
    copyTypescript?: boolean;
    tsconfig?: {
      compilerOptions?: Record<string, unknown>;
      include?: string[];
    };
  };
}

interface Catalog {
  targets: CatalogTarget[];
}

const repoRoot = process.cwd();
const catalog = JSON.parse(
  readFileSync(path.join(repoRoot, "qa", "projects.json"), "utf8")
) as Catalog;

const DEV_PORTS = new Set([3110, 3200, 3314, 3316, 3319, 5432]);
const TEST_APP_PORTS = new Set([3300, 5433]);

function portOf(target: CatalogTarget): number | undefined {
  if (target.serve?.port) return target.serve.port;
  try {
    const url = new URL(target.baseUrl);
    return url.port ? Number(url.port) : undefined;
  } catch {
    return undefined;
  }
}

test("versioned catalog has unique slugs and target ports outside dev/test blocks", () => {
  assert.ok(Array.isArray(catalog.targets) && catalog.targets.length >= 7);
  const slugs = new Set<string>();
  const ports = new Map<number, string>();
  for (const target of catalog.targets) {
    assert.ok(target.slug && !slugs.has(target.slug), `duplicate/empty slug: ${target.slug}`);
    slugs.add(target.slug);
    assert.ok(target.name && target.root && target.baseUrl && target.framework, `incomplete target: ${target.slug}`);
    assert.ok(target.healthPath?.startsWith("/"), `target ${target.slug} needs an absolute healthPath`);
    const port = portOf(target);
    if (port !== undefined) {
      assert.equal(DEV_PORTS.has(port), false, `target ${target.slug} collides with a dev port: ${port}`);
      assert.equal(TEST_APP_PORTS.has(port), false, `target ${target.slug} collides with app/db test port: ${port}`);
      assert.equal(ports.has(port), false, `duplicate target port ${port} on ${target.slug} and ${ports.get(port)}`);
      ports.set(port, target.slug);
    }
    if (target.serve) {
      assert.equal(typeof target.serve.program, "string", `serve.program missing on ${target.slug}`);
      assert.ok(Array.isArray(target.serve.args), `serve.args must be an array on ${target.slug}`);
    }
  }
});

test("security targets are declared in the versioned catalog at fixed ports 3326-3329", () => {
  const expected: Array<[string, number]> = [
    ["fixture-security-vulnerable", 3326],
    ["fixture-security-propose", 3327],
    ["fixture-security-healthy", 3328],
    ["fixture-security-passive", 3329],
  ];
  for (const [slug, port] of expected) {
    const target = catalog.targets.find((entry) => entry.slug === slug);
    assert.ok(target, `missing security target ${slug}`);
    assert.equal(portOf(target), port, `unexpected port for ${slug}`);
    assert.equal(target.baseUrl, `http://127.0.0.1:${port}`);
    assert.ok(target.serve, `${slug} must declare serve`);
    assert.equal(target.serve?.port, port);
    assert.equal(target.healthPath, "/");
  }
});

test("mutable security targets declare a complete declarative setup under the test targets folder", () => {
  const mutable = ["fixture-security-propose", "fixture-security-passive"];
  for (const slug of mutable) {
    const target = catalog.targets.find((entry) => entry.slug === slug);
    assert.ok(target?.setup, `${slug} must declare setup`);
    const setup = target!.setup!;
    assert.ok(setup.from.startsWith("tests/fixtures/"), `${slug} setup.from must be a versioned fixture`);
    assert.equal(existsSync(path.join(repoRoot, setup.from)), true, `missing fixture ${setup.from}`);
    assert.equal(target!.root, `\${QA_TEST_ROOT}/targets/${slug}`);
    assert.equal(setup.gitInit, true, `${slug} needs a git baseline for the sandbox`);
    assert.equal(setup.copyTypescript, true, `${slug} needs TypeScript inside the git baseline`);
    assert.equal(typeof setup.tsconfig?.compilerOptions, "object");
    assert.ok(Array.isArray(setup.tsconfig?.include) && setup.tsconfig!.include!.length > 0);
    if (slug === "fixture-security-passive") {
      assert.ok(
        target!.serve?.args.includes(`\${QA_TEST_ROOT}/targets/${slug}`),
        "passive server must serve the mutable copy, not the fixture file"
      );
    }
  }
});

test("existing fixtures and demo keep their fixed ports and health checks", () => {
  for (const port of [3320, 3321, 3322, 3323, 3324, 3325]) {
    const target = catalog.targets.find((entry) => portOf(entry) === port);
    assert.ok(target, `existing fixture for port ${port} is missing`);
    assert.ok(target!.serve, `existing fixture ${target!.slug} must declare serve`);
    assert.equal(target!.healthPath, "/");
  }
  const demo = catalog.targets.find((entry) => entry.slug === "demo-shop");
  assert.ok(demo?.serve);
  assert.equal(portOf(demo!), 3301);
  assert.equal(demo!.healthPath, "/");
  assert.ok((demo!.healthTimeoutSec ?? 0) >= 60);
});

test("stable targets inside the checkout keep relative roots and linkTypescript stays only in-checkout", () => {
  for (const target of catalog.targets) {
    if (target.setup) continue;
    if (target.root.includes("${")) continue;
    assert.equal(path.isAbsolute(target.root), false, `${target.slug} stable root should be checkout-relative`);
    assert.equal(existsSync(path.join(repoRoot, target.root)), true, `missing root for ${target.slug}: ${target.root}`);
  }
  const tsBadge = catalog.targets.find((entry) => entry.slug === "fixture-ts-badge");
  assert.equal(tsBadge?.linkTypescript, true);
  for (const target of catalog.targets) {
    if (target.setup) {
      assert.notEqual(target.linkTypescript, true, `${target.slug} must use setup.copyTypescript, not linkTypescript`);
    }
  }
});
