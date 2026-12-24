import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  DEPS_ENGINE_CHAIN,
  ENGINES_ENGINE_CHAIN,
  ENGINE_CATALOG_VERSION,
  SECURITY_ENGINE_CATALOG,
  SEMGREP_RULES_RELATIVE_PATH,
  SEMGREP_RULES_VERSION,
  engineById,
  type SecurityEngineId,
} from "../src/lib/security/engine-catalog.ts";
import {
  createDefaultHost,
  minimalEngineEnv,
  probeEngine,
  resolveEngineCommand,
  runEngineProcess,
  type EngineEnv,
  type EngineHost,
  type EngineRunner,
  type EngineRunResult,
} from "../src/lib/security/engine-runner.ts";
import { runSecurityScan } from "../src/lib/security/scan.ts";
import { guardSecurityScan } from "../src/lib/security/scope.ts";
import { moduleOfKind, planFindingMerge } from "../src/lib/security/dedupe.ts";
import { buildLocalSecurityPatch, generateSecurityPatch } from "../src/lib/security/patch.ts";

const cwd = process.cwd();
const fixturesDir = path.join(cwd, "tests", "fixtures", "engines");
const fakeBinDir = path.join(cwd, "fake-engine-bin");
const fakePaths: Record<SecurityEngineId, string> = {
  "osv-scanner": path.join(fakeBinDir, "fake-osv.js"),
  "npm-audit": path.join(fakeBinDir, "fake-npm.js"),
  semgrep: path.join(fakeBinDir, "fake-semgrep.js"),
  gitleaks: path.join(fakeBinDir, "fake-gitleaks.js"),
  "zap-baseline": path.join(fakeBinDir, "fake-zap.js"),
};
const envNames: Record<SecurityEngineId, string> = {
  "osv-scanner": "QA_OSV_SCANNER_PATH",
  "npm-audit": "QA_NPM_PATH",
  semgrep: "QA_SEMGREP_PATH",
  gitleaks: "QA_GITLEAKS_PATH",
  "zap-baseline": "QA_ZAP_PATH",
};
const fixtureNames: Record<SecurityEngineId, string> = {
  "osv-scanner": "osv-vulnerable.json",
  "npm-audit": "npm-audit-vulnerable.json",
  semgrep: "semgrep-results.json",
  gitleaks: "gitleaks-results.json",
  "zap-baseline": "zap-report.json",
};

function readFixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), "utf8");
}

function makeHost(options: { env?: EngineEnv; files?: string[]; cwd?: string } = {}): EngineHost {
  const base = options.cwd ?? cwd;
  const files = new Set((options.files ?? []).map((file) => path.resolve(base, file)));
  return {
    cwd: base,
    nodeExecutable: process.execPath,
    env: { PATH: "", ...(options.env ?? {}) },
    fileExists(filePath: string): boolean {
      return files.has(path.resolve(base, filePath));
    },
  };
}

function idFromCall(input: { executable: string; args: string[] }): SecurityEngineId {
  const haystack = [input.executable, ...input.args].join(" ");
  for (const id of Object.keys(fakePaths) as SecurityEngineId[]) {
    if (haystack.includes(path.basename(fakePaths[id]))) return id;
  }
  throw new Error(`unexpected fake engine call: ${haystack}`);
}

function createStubRunner(options: {
  versions?: Partial<Record<SecurityEngineId, string>>;
  rawOutputs?: Partial<Record<SecurityEngineId, string>>;
  calls?: Array<{ id: SecurityEngineId; args: string[]; env: EngineEnv | undefined; cwd: string }>;
  failures?: Partial<Record<SecurityEngineId, EngineRunResult>>;
} = {}): EngineRunner {
  return async (input) => {
    const id = idFromCall(input);
    options.calls?.push({ id, args: input.args, env: input.env, cwd: input.cwd });
    const failure = options.failures?.[id];
    if (failure) return failure;
    const isVersionCall = input.args.includes("--version") || input.args.includes("version");
    if (isVersionCall) {
      const version = options.versions?.[id] ?? engineById(id).version;
      return { code: 0, stdout: version, stderr: "", timedOut: false, truncated: false };
    }
    if (options.rawOutputs?.[id] !== undefined) {
      return { code: 0, stdout: options.rawOutputs[id]!, stderr: "", timedOut: false, truncated: false };
    }
    return { code: 0, stdout: readFixture(fixtureNames[id]), stderr: "", timedOut: false, truncated: false };
  };
}

test("versioned engine catalog pins exact versions and ships local Semgrep rules", () => {
  assert.equal(ENGINE_CATALOG_VERSION, "2026-12-24.1");
  assert.equal(SEMGREP_RULES_VERSION, "2026-12-24.2");
  assert.equal(existsSync(path.join(cwd, SEMGREP_RULES_RELATIVE_PATH)), true);
  assert.deepEqual([...DEPS_ENGINE_CHAIN], ["osv-scanner", "npm-audit"]);
  assert.deepEqual([...ENGINES_ENGINE_CHAIN], ["semgrep", "gitleaks", "zap-baseline"]);
  const ids = new Set<string>();
  const envs = new Set<string>();
  for (const descriptor of SECURITY_ENGINE_CATALOG) {
    assert.match(descriptor.version, /^\d+\.\d+\.\d+$/);
    assert.ok(descriptor.timeoutMs > 0);
    assert.ok(descriptor.maxFindings > 0);
    assert.equal(ids.has(descriptor.id), false);
    assert.equal(envs.has(descriptor.envPath), false);
    ids.add(descriptor.id);
    envs.add(descriptor.envPath);
  }
  assert.equal(engineById("npm-audit").version, "11.19.1");
  assert.equal(engineById("zap-baseline").network, false);
});

test("minimal engine environment removes Telar secrets and keeps OS/PATH variables", () => {
  const env = minimalEngineEnv({
    PATH: "/usr/bin",
    TEMP: "/tmp",
    GROQ_API_KEY: "secret-key",
    DATABASE_URL: "postgresql://user:pass@localhost/db",
    "npm_config_//registry//_authToken": "never",
    QA_SEMGREP_PATH: "/tmp/semgrep",
    LANG: "C",
  } as EngineEnv);
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.TEMP, "/tmp");
  assert.equal(env.LANG, "C");
  assert.equal(env.GROQ_API_KEY, undefined);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.QA_SEMGREP_PATH, undefined);
  assert.equal(env["npm_config_//registry//_authToken"], undefined);
});

test("engine resolution honors env path, .js wrappers, PATH and npm-cli.js", () => {
  const semgrepHost = makeHost({
    env: { QA_SEMGREP_PATH: fakePaths.semgrep },
    files: [fakePaths.semgrep],
  });
  const resolvedSemgrep = resolveEngineCommand(engineById("semgrep"), semgrepHost);
  assert.equal(resolvedSemgrep.ok, true);
  if (resolvedSemgrep.ok) {
    assert.equal(resolvedSemgrep.command, process.execPath);
    assert.deepEqual(resolvedSemgrep.argsPrefix, [path.resolve(fakePaths.semgrep)]);
  }

  const missing = resolveEngineCommand(engineById("semgrep"), makeHost());
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.reasonCode, "not-installed");

  const gitleaksName = process.platform === "win32" ? "gitleaks.exe" : "gitleaks";
  const binDir = path.join(fakeBinDir, "pathbin");
  const gitleaksPath = path.join(binDir, gitleaksName);
  const pathHost = makeHost({
    env: { PATH: binDir, ...(process.platform === "win32" ? { PATHEXT: ".exe" } : {}) },
    files: [gitleaksPath],
  });
  const resolvedPath = resolveEngineCommand(engineById("gitleaks"), pathHost);
  assert.equal(resolvedPath.ok, true);
  if (resolvedPath.ok) assert.equal(resolvedPath.binaryPath, path.resolve(gitleaksPath));

  const npmCli = path.join(fakeBinDir, "npm-cli.js");
  const npmHost = makeHost({ env: { npm_execpath: npmCli, PATH: "" }, files: [npmCli] });
  const resolvedNpm = resolveEngineCommand(engineById("npm-audit"), npmHost);
  assert.equal(resolvedNpm.ok, true);
  if (resolvedNpm.ok) {
    assert.equal(resolvedNpm.command, process.execPath);
    assert.deepEqual(resolvedNpm.argsPrefix, [path.resolve(npmCli)]);
  }
});

test("probeEngine runs the version command before approving and blocks missing/mismatched pins", async () => {
  const host = makeHost({ env: { QA_GITLEAKS_PATH: fakePaths.gitleaks }, files: [fakePaths.gitleaks] });

  const calls: string[][] = [];
  const okRunner: EngineRunner = async (input) => {
    calls.push(input.args);
    return { code: 0, stdout: "8.30.1", stderr: "", timedOut: false, truncated: false };
  };
  const approved = await probeEngine(engineById("gitleaks"), { host, runner: okRunner });
  assert.equal(approved.ok, true);
  if (approved.ok) assert.equal(approved.detectedVersion, "8.30.1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.[1], "version");

  const mismatch = await probeEngine(engineById("gitleaks"), {
    host,
    runner: async () => ({ code: 0, stdout: "8.29.0", stderr: "", timedOut: false, truncated: false }),
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) {
    assert.equal(mismatch.status, "skipped");
    assert.equal(mismatch.reasonCode, "version-mismatch");
    assert.equal(mismatch.detectedVersion, "8.29.0");
  }

  let missingCalls = 0;
  const missing = await probeEngine(engineById("gitleaks"), {
    host: makeHost(),
    runner: async () => {
      missingCalls += 1;
      return { code: 0, stdout: "", stderr: "", timedOut: false, truncated: false };
    },
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.reasonCode, "not-installed");
    assert.equal(missingCalls, 0);
  }
});

test("default npm-audit resolution matches the pinned catalog version", async () => {
  const probe = await probeEngine(engineById("npm-audit"), {
    host: createDefaultHost(process.env, process.cwd()),
  });
  const expectedMajor = engineById("npm-audit").version.split(".")[0];
  assert.equal(
    probe.ok,
    true,
    `expected npm-cli.js ${expectedMajor}.x, got ${probe.ok ? probe.detectedVersion : probe.reasonCode}`
  );
  if (probe.ok) {
    assert.equal(probe.detectedVersion.split(".")[0], expectedMajor);
    assert.equal(probe.expectedVersion, `${expectedMajor}.x`);
  }
});

test("default engine runner spawns without shell, hides secrets and enforces caps/timeout", async () => {
  const env = minimalEngineEnv({ ...process.env, GROQ_API_KEY: "should-not-leak" });
  const clean = await runEngineProcess({
    executable: process.execPath,
    args: ["-e", "process.stdout.write(process.env.GROQ_API_KEY ?? 'stripped')"],
    cwd,
    timeoutMs: 5_000,
    outputLimitBytes: 1024,
    env,
  });
  assert.equal(clean.code, 0);
  assert.equal(clean.stdout, "stripped");
  assert.equal(clean.timedOut, false);

  const capped = await runEngineProcess({
    executable: process.execPath,
    args: ["-e", "process.stdout.write('x'.repeat(500))"],
    cwd,
    timeoutMs: 5_000,
    outputLimitBytes: 20,
    env,
  });
  assert.equal(capped.truncated, true);

  const timed = await runEngineProcess({
    executable: process.execPath,
    args: ["-e", "setTimeout(() => {}, 3000)"],
    cwd,
    timeoutMs: 250,
    outputLimitBytes: 1024,
    env,
  });
  assert.equal(timed.timedOut, true);
});

test("timeout kills the whole engine process tree even when a grandchild holds pipes", async () => {
  const tmpDir = await mkdtemp(path.join(tmpdir(), "telar-engine-tree-"));
  try {
    const grandScript = path.join(tmpDir, "grandchild.js");
    const childScript = path.join(tmpDir, "child.js");
    const childPidFile = path.join(tmpDir, "child.pid");
    const grandPidFile = path.join(tmpDir, "grand.pid");
    await writeFile(
      grandScript,
      `require("node:fs").writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);`,
      "utf8"
    );
    await writeFile(
      childScript,
      `const { spawn } = require("node:child_process"); const fs = require("node:fs"); const [,, grand, grandPid, childPid] = process.argv; fs.writeFileSync(childPid, String(process.pid)); spawn(process.execPath, [grand, grandPid], { stdio: "ignore" }); setInterval(() => {}, 1000);`,
      "utf8"
    );
    const pending = runEngineProcess({
      executable: process.execPath,
      args: [childScript, grandScript, grandPidFile, childPidFile],
      cwd: tmpDir,
      timeoutMs: 2_000,
      outputLimitBytes: 1024,
      env: minimalEngineEnv(process.env),
    });
    const readyDeadline = Date.now() + 1_500;
    while (
      Date.now() < readyDeadline &&
      (!existsSync(childPidFile) || !existsSync(grandPidFile))
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const result = await pending;
    assert.equal(result.timedOut, true);
    assert.equal(existsSync(childPidFile), true, "child wrote its pid before timeout");
    assert.equal(existsSync(grandPidFile), true, "grandchild wrote its pid before timeout");
    const childPid = Number(readFileSync(childPidFile, "utf8"));
    const grandPid = Number(readFileSync(grandPidFile, "utf8"));
    assert.ok(childPid > 0 && grandPid > 0);
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline && (alive(childPid) || alive(grandPid))) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(alive(childPid), false, "child process killed");
    assert.equal(alive(grandPid), false, "grandchild process killed");
  } finally {
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("deps module prefers installed OSV-Scanner and normalizes its findings into the scan summary", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "telar-deps-"));
  const lockfile = path.join(rootPath, "package-lock.json");
  await writeFile(lockfile, "{}", "utf8");
  try {
    const host = makeHost({
      env: { QA_OSV_SCANNER_PATH: fakePaths["osv-scanner"] },
      files: [fakePaths["osv-scanner"], lockfile],
    });
    const calls: Array<{ id: SecurityEngineId; args: string[]; env: EngineEnv | undefined; cwd: string }> = [];
    const result = await runSecurityScan({
      project: { id: 1, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath },
      files: [],
      routes: [],
      modules: ["deps"],
      authorized: true,
      engineRunner: createStubRunner({ calls }),
      engineHost: host,
    });
    assert.equal(result.ok, true);
    assert.equal(result.status, "completed");
    assert.equal(result.summary.moduleStatus.deps, "ok");
    assert.equal(result.summary.engines?.["osv-scanner"]?.status, "ok");
    assert.equal(result.summary.engines?.["osv-scanner"]?.findings, 2);
    assert.equal(result.summary.engines?.["npm-audit"], undefined);
    assert.equal(result.summary.engineCatalogVersion, ENGINE_CATALOG_VERSION);
    assert.equal(result.summary.engineRulesVersion, SEMGREP_RULES_VERSION);
    assert.equal(result.findings.length, 2);
    assert.ok(result.findings.every((finding) => finding.kind === "deps-vulnerability"));
    const scanCall = calls.find((call) => call.args.includes("scan"));
    assert.ok(scanCall);
    assert.equal(scanCall?.cwd, rootPath);
    assert.deepEqual(scanCall?.args.slice(1), [
      "scan",
      "source",
      "--lockfile",
      "package-lock.json",
      "--format",
      "json",
    ]);
    assert.equal(scanCall?.env?.GROQ_API_KEY, undefined);
  } finally {
    await rm(rootPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("deps module falls back to npm audit and reports OSV as skipped not-installed", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "telar-deps-fallback-"));
  const lockfile = path.join(rootPath, "package-lock.json");
  await writeFile(lockfile, "{}", "utf8");
  try {
    const host = makeHost({
      env: { QA_NPM_PATH: fakePaths["npm-audit"] },
      files: [fakePaths["npm-audit"], lockfile],
    });
    const calls: Array<{ id: SecurityEngineId; args: string[]; env: EngineEnv | undefined; cwd: string }> = [];
    const result = await runSecurityScan({
      project: { id: 2, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath },
      files: [],
      routes: [],
      modules: ["deps"],
      authorized: true,
      engineRunner: createStubRunner({ calls }),
      engineHost: host,
    });
    assert.equal(result.summary.moduleStatus.deps, "ok");
    assert.equal(result.summary.engines?.["osv-scanner"]?.status, "skipped");
    assert.equal(result.summary.engines?.["osv-scanner"]?.reasonCode, "not-installed");
    assert.equal(result.summary.engines?.["npm-audit"]?.status, "ok");
    assert.equal(result.summary.engines?.["npm-audit"]?.findings, 4);
    assert.equal(result.findings.length, 4);
    const auditCall = calls.find((call) => call.args.includes("audit"));
    assert.ok(auditCall);
    assert.deepEqual(auditCall?.args.slice(1), ["audit", "--json", "--package-lock-only"]);
  } finally {
    await rm(rootPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("deps module skips without lockfile and never invokes a runner", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "telar-deps-empty-"));
  try {
    const host = makeHost({
      env: { QA_OSV_SCANNER_PATH: fakePaths["osv-scanner"] },
      files: [fakePaths["osv-scanner"]],
    });
    let calls = 0;
    const result = await runSecurityScan({
      project: { id: 3, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath },
      files: [],
      routes: [],
      modules: ["deps"],
      authorized: true,
      engineRunner: async () => {
        calls += 1;
        return { code: 0, stdout: "", stderr: "", timedOut: false, truncated: false };
      },
      engineHost: host,
    });
    assert.equal(calls, 0);
    assert.equal(result.findings.length, 0);
    assert.equal(result.summary.moduleStatus.deps, "skipped");
    assert.match(result.summary.skippedModules.deps ?? "", /package-lock\.json/);
    assert.equal(result.summary.engines?.["osv-scanner"]?.reasonCode, "sin-lockfile");
    assert.equal(result.summary.engines?.["npm-audit"]?.reasonCode, "sin-lockfile");
  } finally {
    await rm(rootPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("engines module runs all pinned local engines and reports per-engine states", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "telar-engines-"));
  try {
    const host = makeHost({
      env: {
        QA_SEMGREP_PATH: fakePaths.semgrep,
        QA_GITLEAKS_PATH: fakePaths.gitleaks,
        QA_ZAP_PATH: fakePaths["zap-baseline"],
      },
      files: [fakePaths.semgrep, fakePaths.gitleaks, fakePaths["zap-baseline"]],
    });
    const calls: Array<{ id: SecurityEngineId; args: string[]; env: EngineEnv | undefined; cwd: string }> = [];
    const result = await runSecurityScan({
      project: { id: 4, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath },
      files: [],
      routes: [],
      modules: ["engines"],
      authorized: true,
      engineRunner: createStubRunner({ calls }),
      engineHost: host,
    });
    assert.equal(result.summary.moduleStatus.engines, "ok");
    assert.equal(result.summary.engines?.semgrep?.status, "ok");
    assert.equal(result.summary.engines?.gitleaks?.status, "ok");
    assert.equal(result.summary.engines?.["zap-baseline"]?.status, "ok");
    assert.equal(result.summary.engines?.semgrep?.findings, 2);
    assert.equal(result.summary.engines?.gitleaks?.findings, 2);
    assert.equal(result.summary.engines?.["zap-baseline"]?.findings, 2);
    assert.equal(result.findings.length, 6);
    assert.deepEqual(new Set(result.findings.map((finding) => finding.kind)), new Set(["engine-sast", "engine-secret", "engine-zap"]));
    const semgrepCall = calls.find((call) => call.id === "semgrep" && call.args.includes("scan"));
    assert.ok(semgrepCall);
    assert.ok(semgrepCall?.args.includes("--metrics=off"));
    assert.ok(semgrepCall?.args.includes("--disable-version-check"));
    assert.ok(semgrepCall?.args.some((arg) => arg.endsWith(path.join("resources", "security", "semgrep-rules.yml"))));
    assert.equal(semgrepCall?.args.includes("p/security-audit"), false);
    const zapCall = calls.find((call) => call.id === "zap-baseline" && call.args.includes("-t"));
    assert.ok(zapCall);
    assert.equal(zapCall?.args[1], "-t");
    assert.equal(zapCall?.args[2], "http://127.0.0.1:3329");
    assert.equal(zapCall?.args[3], "-J");
    assert.match(String(zapCall?.args[4]), /report\.json$/);
    assert.deepEqual(zapCall?.args.slice(-2), ["-z", "-silent"]);
  } finally {
    await rm(rootPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("oversized report files from gitleaks/ZAP are rejected before parsing", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "telar-engine-report-"));
  try {
    const host = makeHost({
      env: {
        QA_SEMGREP_PATH: fakePaths.semgrep,
        QA_GITLEAKS_PATH: fakePaths.gitleaks,
        QA_ZAP_PATH: fakePaths["zap-baseline"],
      },
      files: [fakePaths.semgrep, fakePaths.gitleaks, fakePaths["zap-baseline"]],
    });
    const base = createStubRunner();
    const runner: EngineRunner = async (input) => {
      const id = idFromCall(input);
      const isVersionCall = input.args.includes("--version") || input.args.includes("version");
      if (id === "gitleaks" && !isVersionCall) {
        const flag = input.args.indexOf("--report-path");
        const reportPath = input.args[flag + 1];
        await writeFile(reportPath, "x".repeat(2 * 1024 * 1024 + 128), "utf8");
        return { code: 1, stdout: "", stderr: "", timedOut: false, truncated: false };
      }
      return base(input);
    };
    const result = await runSecurityScan({
      project: { id: 8, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath },
      files: [],
      routes: [],
      modules: ["engines"],
      authorized: true,
      engineRunner: runner,
      engineHost: host,
    });
    assert.equal(result.summary.engines?.gitleaks?.status, "failed");
    assert.equal(result.summary.engines?.gitleaks?.reasonCode, "output-limit");
    assert.equal(result.summary.engines?.semgrep?.status, "ok");
    assert.equal(result.summary.engines?.["zap-baseline"]?.status, "ok");
    assert.equal(result.summary.moduleStatus.engines, "partial");
    assert.equal(result.findings.length, 4);
  } finally {
    await rm(rootPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("unexpected engine orchestration exceptions fail only that module", async () => {
  const host: EngineHost = {
    cwd,
    nodeExecutable: process.execPath,
    env: {},
    fileExists(): boolean {
      throw new Error("boom");
    },
  };
  const result = await runSecurityScan({
    project: { id: 9, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath: cwd },
    files: [],
    routes: [],
    modules: ["deps"],
    authorized: true,
    engineRunner: createStubRunner(),
    engineHost: host,
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.moduleStatus.deps, "failed");
  assert.match(result.summary.skippedModules.deps ?? "", /falló|boom/);
});

test("engines module reports partial status when some pinned binaries are missing", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "telar-engines-partial-"));
  try {
    const host = makeHost({
      env: { QA_SEMGREP_PATH: fakePaths.semgrep },
      files: [fakePaths.semgrep],
    });
    const result = await runSecurityScan({
      project: { id: 5, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath },
      files: [],
      routes: [],
      modules: ["engines"],
      authorized: true,
      engineRunner: createStubRunner(),
      engineHost: host,
    });
    assert.equal(result.summary.moduleStatus.engines, "partial");
    assert.equal(result.summary.engines?.semgrep?.status, "ok");
    assert.equal(result.summary.engines?.gitleaks?.status, "skipped");
    assert.equal(result.summary.engines?.gitleaks?.reasonCode, "not-installed");
    assert.equal(result.summary.engines?.["zap-baseline"]?.status, "skipped");
    assert.equal(result.findings.length, 2);
    assert.match(result.summary.skippedModules.engines ?? "", /1 de 3/);
  } finally {
    await rm(rootPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("engines module marks parse failures per engine without discarding other findings", async () => {
  const rootPath = await mkdtemp(path.join(tmpdir(), "telar-engines-parse-"));
  try {
    const host = makeHost({
      env: {
        QA_SEMGREP_PATH: fakePaths.semgrep,
        QA_GITLEAKS_PATH: fakePaths.gitleaks,
        QA_ZAP_PATH: fakePaths["zap-baseline"],
      },
      files: [fakePaths.semgrep, fakePaths.gitleaks, fakePaths["zap-baseline"]],
    });
    const result = await runSecurityScan({
      project: { id: 6, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath },
      files: [],
      routes: [],
      modules: ["engines"],
      authorized: true,
      engineRunner: createStubRunner({ rawOutputs: { semgrep: "not-json" } }),
      engineHost: host,
    });
    assert.equal(result.summary.moduleStatus.engines, "partial");
    assert.equal(result.summary.engines?.semgrep?.status, "failed");
    assert.equal(result.summary.engines?.semgrep?.reasonCode, "parse-error");
    assert.equal(result.summary.engines?.gitleaks?.status, "ok");
    assert.equal(result.summary.engines?.["zap-baseline"]?.status, "ok");
    assert.equal(result.findings.length, 4);
  } finally {
    await rm(rootPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("guard keeps the historical default modules and accepts deps/engines only explicitly", () => {
  const defaultGuard = guardSecurityScan({
    projectMode: "folder",
    baseUrl: "http://127.0.0.1:3329",
    authorized: true,
  });
  assert.equal(defaultGuard.ok, true);
  if (defaultGuard.ok) assert.deepEqual(defaultGuard.modules, ["sast", "passive", "xss"]);

  const explicit = guardSecurityScan({
    projectMode: "folder",
    baseUrl: "http://127.0.0.1:3329",
    authorized: true,
    modules: ["deps", "engines"],
  });
  assert.equal(explicit.ok, true);
  if (explicit.ok) assert.deepEqual(explicit.modules, ["deps", "engines"]);
});

test("dedupe maps engine/deps kinds and never resolves skipped/partial modules", () => {
  assert.equal(moduleOfKind("deps-vulnerability"), "deps");
  assert.equal(moduleOfKind("engine-sast"), "engines");
  assert.equal(moduleOfKind("engine-secret"), "engines");
  assert.equal(moduleOfKind("engine-zap"), "engines");
  const existing = [
    { id: 1, findingKey: "engine:gitleaks:r:f:h", kind: "engine-secret", status: "pending" },
    { id: 2, findingKey: "deps:npm:a@1:ghsa", kind: "deps-vulnerability", status: "pending" },
  ];
  const partial = planFindingMerge(existing, [], { engines: "partial" });
  assert.deepEqual(partial.resolveIds, []);
  const skipped = planFindingMerge(existing, [], { engines: "skipped", deps: "skipped" });
  assert.deepEqual(skipped.resolveIds, []);
  const ok = planFindingMerge(existing, [], { engines: "ok", deps: "ok" });
  assert.deepEqual(ok.resolveIds.filter((id) => id === 1 || id === 2), [1, 2]);
});

test("engine and dependency findings never get an automatic or LLM patch", async () => {
  const content = "export function bad(value: string) {\n  eval(value);\n}\n";
  assert.equal(
    buildLocalSecurityPatch(
      {
        kind: "engine-sast",
        title: "Semgrep · eval",
        filePath: "src/bad.ts",
        line: 2,
        evidence: { rule: "telar.eval-usage", engine: "semgrep" },
        remediation: "fix",
      },
      "src/bad.ts",
      content
    ),
    null
  );
  assert.equal(
    buildLocalSecurityPatch(
      {
        kind: "deps-vulnerability",
        title: "Dependencia vulnerable",
        filePath: "package-lock.json",
        line: 1,
        evidence: { packageName: "lodash" },
        remediation: "fix",
      },
      "package-lock.json",
      "{}"
    ),
    null
  );
  let fetchCalled = false;
  const generated = await generateSecurityPatch({
    finding: {
      kind: "engine-secret",
      title: "gitleaks secret",
      rationale: "why",
      remediation: "fix",
      filePath: "src/config.ts",
      line: 3,
      evidence: { maskedValue: "qa-t…3a" },
    },
    filePath: "src/config.ts",
    content: 'const token = "qa-t…3a";\n',
    groqApiKey: "fake-key",
    fetchImpl: (async () => {
      fetchCalled = true;
      throw new Error("fetch must not be called");
    }) as typeof fetch,
  });
  assert.equal(fetchCalled, false);
  assert.equal(generated.candidate, null);
  assert.equal(generated.provider, "security-local");
  assert.equal(generated.tokens.totalTokens, 0);
  assert.match(generated.failureReason ?? "", /motores|dependencias/i);
});

test("default security scan contract still runs only the historical modules", async () => {
  const result = await runSecurityScan({
    project: { id: 7, mode: "folder", baseUrl: "http://127.0.0.1:3329", rootPath: cwd },
    files: [],
    routes: [],
    modules: ["sast"],
    authorized: true,
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.moduleStatus.sast, "ok");
  assert.equal("deps" in result.summary.moduleStatus, false);
  assert.equal("engines" in result.summary.moduleStatus, false);
  assert.equal(result.summary.engines, undefined);
});

test("createDefaultHost reads real files and exposes node executable", () => {
  const host = createDefaultHost({ PATH: "" }, cwd);
  assert.equal(host.nodeExecutable, process.execPath);
  assert.equal(host.fileExists(path.join(cwd, "package.json")), true);
  assert.equal(host.fileExists(path.join(cwd, "does-not-exist-xyz")), false);
});
