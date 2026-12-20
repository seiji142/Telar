import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  applySecurityPatchToDisk,
  proposeSecurityPatch,
  type PatchPipelineDeps,
} from "../src/lib/security/patch-pipeline.ts";
import {
  buildLocalSecurityPatch,
  generateSecurityPatch,
  redactSecretsInText,
} from "../src/lib/security/patch.ts";
import type { SecurityPatch } from "../src/db/schema.ts";

const SECRET = "sk_live_FAKE1234567ef";
const ROOT_PAGE = [
  `export const STRIPE_KEY = "${SECRET}";`,
  `export function render(q: string) {`,
  `  return \`<div>${"${q}"}</div>\`;`,
  `}`,
].join("\n");

function fixtureFinding(line = 1) {
  return {
    kind: "sast-secret",
    title: "Clave secreta de Stripe hardcodeada",
    rationale: "secret",
    remediation: "move to env",
    filePath: "app/search/page.ts",
    line,
    evidence: { patternId: "stripe-secret-key", maskedValue: "sk_l…ef" },
  };
}

async function makeDirs() {
  const base = await mkdtemp(path.join(tmpdir(), "security-patch-"));
  const root = path.join(base, "project");
  const sandbox = path.join(base, "sandbox");
  await mkdir(path.join(root, "app", "search"), { recursive: true });
  await mkdir(path.join(sandbox, "app", "search"), { recursive: true });
  await writeFile(path.join(root, "app", "search", "page.ts"), ROOT_PAGE, "utf8");
  return { base, root, sandbox };
}

function fakeDeps(input: {
  sandbox: string;
  root: string;
  gateResults: Array<"ok" | "failed" | "skipped">;
  errors?: string[];
}): Partial<PatchPipelineDeps> {
  let gateIndex = 0;
  return {
    ensureSandbox: async () => ({
      kind: "worktree",
      root: input.sandbox,
      projectRoot: input.root,
      ready: true,
    }),
    seedSandbox: async (sandbox, files) => {
      for (const file of files) {
        const target = path.join(sandbox.root, file.filePath);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, file.content, "utf8");
      }
    },
    writeInSandbox: async (sandbox, filePath, content) => {
      const target = path.join(sandbox.root, filePath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
    },
    typecheckProject: async () => {
      const status = input.gateResults[Math.min(gateIndex, input.gateResults.length - 1)] ?? "ok";
      gateIndex += 1;
      return {
        status,
        durationMs: 5,
        ...(status === "failed" ? { reason: "errores", errors: input.errors ?? ["app/search/page.ts:1:1 error TS1: bad"] } : {}),
        ...(status === "skipped" ? { reason: "sin-typescript-instalado" } : {}),
      };
    },
    writeProjectFile: async (root, filePath, content) => {
      const target = path.join(root, filePath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
      return target;
    },
  };
}

test("local patch moves a hardcoded secret to process.env and masks the diff", () => {
  const patch = buildLocalSecurityPatch(fixtureFinding(), "app/search/page.ts", ROOT_PAGE);
  assert.ok(patch);
  assert.equal(patch?.secretInvolved, true);
  assert.match(patch?.afterContent ?? "", /export const STRIPE_KEY = process\.env\.STRIPE_KEY;/);
  assert.equal(patch?.afterContent.includes(SECRET), false);
  assert.equal(patch?.diff.includes(SECRET), false);
  assert.match(patch?.diff ?? "", /sk_l…ef/);
  assert.match(patch?.explanation ?? "", /STRIPE_KEY/);
  assert.match(patch?.explanation ?? "", /rotar/i);
});

test("local patch turns innerHTML into textContent and escapes template interpolation", () => {
  const inner = buildLocalSecurityPatch(
    {
      kind: "sast-pattern",
      title: "innerHTML",
      filePath: "src/a.ts",
      line: 1,
      evidence: { patternId: "inner-html-assignment" },
      remediation: "textContent",
    },
    "src/a.ts",
    `element.innerHTML = value;\n`
  );
  assert.ok(inner);
  assert.match(inner?.afterContent ?? "", /element\.textContent = value/);

  const xss = buildLocalSecurityPatch(
    {
      kind: "xss-reflected",
      title: "XSS",
      filePath: "app/search/page.ts",
      line: 3,
      evidence: { request: { method: "GET", url: "http://127.0.0.1/search?q=x", query: { q: "x" } } },
      remediation: "escape",
    },
    "app/search/page.ts",
    ROOT_PAGE
  );
  assert.ok(xss);
  assert.match(xss?.afterContent ?? "", /qaEscapeHtml\(q\)/);
  assert.match(xss?.afterContent ?? "", /const qaEscapeHtml/);
});

test("Propose runs the patch in the sandbox worktree, compiles it and never touches the real folder", async () => {
  const dirs = await makeDirs();
  try {
    const result = await proposeSecurityPatch({
      project: { id: 1, rootPath: dirs.root },
      finding: fixtureFinding(),
      file: { filePath: "app/search/page.ts", content: ROOT_PAGE },
      deps: fakeDeps({ sandbox: dirs.sandbox, root: dirs.root, gateResults: ["ok", "ok"] }),
    });
    assert.equal(result.ok, true);
    assert.equal(result.status, "proposed");
    assert.equal(result.gate.status, "ok");
    assert.equal(result.provider, "security-local");
    assert.equal(result.patches.length, 1);
    const publicPatch = {
      ...result.patches[0],
      beforeContent: undefined,
      afterContent: undefined,
    };
    assert.equal(JSON.stringify(publicPatch).includes(SECRET), false, "visible patch fields must mask the secret literal");
    assert.equal(result.diff.includes(SECRET), false);
    assert.equal(await readFile(path.join(dirs.root, "app", "search", "page.ts"), "utf8"), ROOT_PAGE);
    assert.match(
      await readFile(path.join(dirs.sandbox, "app", "search", "page.ts"), "utf8"),
      /process\.env\.STRIPE_KEY/
    );
  } finally {
    await rm(dirs.base, { recursive: true, force: true });
  }
});

test("Propose rejects a patch that breaks tsc and keeps the real folder untouched", async () => {
  const dirs = await makeDirs();
  try {
    const result = await proposeSecurityPatch({
      project: { id: 1, rootPath: dirs.root },
      finding: fixtureFinding(),
      file: { filePath: "app/search/page.ts", content: ROOT_PAGE },
      deps: fakeDeps({ sandbox: dirs.sandbox, root: dirs.root, gateResults: ["ok", "failed"] }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, "failed");
    assert.equal(result.gate.status, "failed");
    assert.equal(result.patches.length, 0);
    assert.equal(await readFile(path.join(dirs.root, "app", "search", "page.ts"), "utf8"), ROOT_PAGE);
    assert.equal(
      await readFile(path.join(dirs.sandbox, "app", "search", "page.ts"), "utf8"),
      ROOT_PAGE,
      "sandbox returns to the previous bytes after a rejected patch"
    );
  } finally {
    await rm(dirs.base, { recursive: true, force: true });
  }
});

test("Propose requires a resolvable file:line and a real compiler", async () => {
  const noLine = await proposeSecurityPatch({
    project: { id: 1, rootPath: "x" },
    finding: { ...fixtureFinding(), filePath: null, line: null },
    file: { filePath: "app/search/page.ts", content: ROOT_PAGE },
  });
  assert.equal(noLine.ok, false);
  assert.match(noLine.summary, /archivo:línea/);

  const dirs = await makeDirs();
  try {
    const noCompiler = await proposeSecurityPatch({
      project: { id: 1, rootPath: dirs.root },
      finding: fixtureFinding(),
      file: { filePath: "app/search/page.ts", content: ROOT_PAGE },
      deps: fakeDeps({ sandbox: dirs.sandbox, root: dirs.root, gateResults: ["skipped"] }),
    });
    assert.equal(noCompiler.ok, false);
    assert.equal(noCompiler.gate.status, "skipped");
  } finally {
    await rm(dirs.base, { recursive: true, force: true });
  }
});

test("Apply promotes only with a green gate and restores bytes when tsc rejects", async () => {
  const dirs = await makeDirs();
  try {
    const patch = buildLocalSecurityPatch(fixtureFinding(), "app/search/page.ts", ROOT_PAGE);
    assert.ok(patch);
    const securityPatch: SecurityPatch = {
      filePath: patch!.filePath,
      searchBlock: patch!.searchBlock,
      replaceBlock: patch!.replaceBlock,
      beforeContent: patch!.beforeContent,
      afterContent: patch!.afterContent,
      linesAdded: patch!.linesAdded,
      linesRemoved: patch!.linesRemoved,
      explanation: patch!.explanation,
    };

    const ok = await applySecurityPatchToDisk({
      projectRoot: dirs.root,
      patch: securityPatch,
      deps: fakeDeps({ sandbox: dirs.sandbox, root: dirs.root, gateResults: ["ok", "ok"] }),
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.gate.status, "ok");
    assert.match(await readFile(path.join(dirs.root, "app", "search", "page.ts"), "utf8"), /process\.env\.STRIPE_KEY/);

    await writeFile(path.join(dirs.root, "app", "search", "page.ts"), ROOT_PAGE, "utf8");
    const rejected = await applySecurityPatchToDisk({
      projectRoot: dirs.root,
      patch: securityPatch,
      deps: fakeDeps({
        sandbox: dirs.sandbox,
        root: dirs.root,
        gateResults: ["ok", "failed"],
        errors: ["app/search/page.ts:1:1 error TS2304: Cannot find name 'process'"],
      }),
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.gate.status, "failed");
    assert.equal(
      await readFile(path.join(dirs.root, "app", "search", "page.ts"), "utf8"),
      ROOT_PAGE,
      "real file is restored after a failed gate"
    );
  } finally {
    await rm(dirs.base, { recursive: true, force: true });
  }
});

test("partial PEM slices never leak the base64 body into search blocks or provider prompts", async () => {
  const bodyLines = Array.from({ length: 20 }, (_, index) => `MIIEsecretbodyline${index + 1}`);
  const content = [
    "const key = `-----BEGIN RSA PRIVATE KEY-----",
    ...bodyLines,
    "-----END RSA PRIVATE KEY-----`;",
    `const password = "super-secret-password";`,
    `return <div dangerouslySetInnerHTML={{ __html: html }} />;`,
  ].join("\n");
  const genericLine = 23;
  const built = buildLocalSecurityPatch(
    {
      kind: "sast-secret",
      title: "Secreto genérico",
      filePath: "src/a.ts",
      line: genericLine,
      evidence: { patternId: "generic-secret-assignment" },
      remediation: "env",
    },
    "src/a.ts",
    content
  );
  assert.ok(built);
  assert.equal(built?.searchBlock.includes("MIIEsecretbodyline"), false);
  assert.equal(built?.replaceBlock.includes("MIIEsecretbodyline"), false);
  assert.equal(built?.diff.includes("MIIEsecretbodyline"), false);
  assert.match(built?.searchBlock ?? "", /\[REDACTED PRIVATE KEY\]/);

  let capturedBody = "";
  const fetchStub = (async (_url: string, init?: RequestInit) => {
    capturedBody = String(init?.body ?? "");
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ search: "nope", replace: "nope", explanation: "x" }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;
  await generateSecurityPatch({
    finding: {
      kind: "sast-pattern",
      title: "dangerouslySetInnerHTML",
      rationale: "x",
      remediation: "y",
      filePath: "src/a.ts",
      line: 24,
      evidence: { patternId: "dangerously-set-inner-html" },
    },
    filePath: "src/a.ts",
    content,
    groqApiKey: "test-key",
    fetchImpl: fetchStub,
  });
  assert.ok(capturedBody.length > 0);
  assert.equal(capturedBody.includes("MIIEsecretbodyline"), false);
  assert.equal(capturedBody.includes("super-secret-password"), false);
});

test("secrets are redacted before any provider prompt", async () => {
  const redacted = redactSecretsInText(`const token = "${SECRET}";\nexport function f() {}`);
  assert.equal(redacted.includes(SECRET), false);

  let capturedBody = "";
  const fetchStub = (async (_url: string, init?: RequestInit) => {
    capturedBody = String(init?.body ?? "");
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ search: "nope", replace: "nope", explanation: "x" }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;
  const result = await generateSecurityPatch({
    finding: {
      kind: "sast-pattern",
      title: "dangerouslySetInnerHTML",
      rationale: "x",
      remediation: "y",
      filePath: "src/a.tsx",
      line: 1,
      evidence: { patternId: "dangerously-set-inner-html" },
    },
    filePath: "src/a.tsx",
    content: `const token = "${SECRET}";\nreturn <div dangerouslySetInnerHTML={{ __html: html }} />;\n`,
    groqApiKey: "test-key",
    fetchImpl: fetchStub,
  });
  assert.ok(capturedBody.length > 0, "provider should be called for a non-local pattern");
  assert.equal(capturedBody.includes(SECRET), false, "secret must be masked in provider prompt");
  assert.equal(result.candidate, null);
});
