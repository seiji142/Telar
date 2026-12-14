#!/usr/bin/env node
/**
 * Measures the repair router against a running environment and prints what the
 * provider actually charged.
 *
 * Usage:
 *   node scripts/qa-router-measure.mjs --url http://127.0.0.1:3300 \
 *     [--project demo] [--flow FLW-01] [--key <groq key>] [--short]
 *
 * The key is read from `--key` or from `GROQ_API_KEY` in the environment; the
 * script never writes it anywhere. Without a key the local engine answers and
 * the numbers say nothing about the router, so it warns and stops unless
 * `--local` is passed on purpose.
 *
 * What it prints per flow: turns spent, tokens measured, how many of those came
 * from the provider's cache, which model produced each patch, the run verdict
 * and how long it took.
 */

const args = process.argv.slice(2);
function arg(name, fallback = undefined) {
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && index + 1 < args.length && !args[index + 1].startsWith("--")) {
    return args[index + 1];
  }
  return fallback;
}
function flag(name) {
  return args.includes(`--${name}`);
}

const baseUrl = arg("url", "http://127.0.0.1:3300").replace(/\/$/, "");
const projectNeedle = arg("project", "demo");
const onlyFlow = arg("flow");
const key = arg("key", process.env.GROQ_API_KEY ?? "");
const allowLocal = flag("local");

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`GET ${path} -> HTTP ${response.status}`);
  return response.json();
}

function summarize(id, code, label, repair, elapsedMs) {
  const calls = repair.toolCalls ?? [];
  const turns = Math.max(0, ...calls.map((call) => call.turn ?? 0));
  const cached = calls.reduce((sum, call) => sum + (call.cachedTokens ?? 0), 0);
  const models = [...new Set((repair.patches ?? []).map((patch) => patch.model).filter(Boolean))];
  return {
    id,
    code,
    label,
    status: repair.status,
    turns,
    totalTokens: repair.totalTokens,
    promptTokens: repair.promptTokens,
    completionTokens: repair.completionTokens,
    cachedTokens: cached,
    models,
    isolated: [...new Set((repair.patches ?? []).map((patch) => patch.isolation?.kind).filter(Boolean))],
    gates: [...new Set((repair.patches ?? []).map((patch) => patch.gate?.status).filter(Boolean))],
    durationMs: repair.durationMs ?? elapsedMs,
    summary: String(repair.summary ?? "").slice(0, 160),
  };
}

const listed = await getJson("/api/projects");
const project = listed.projects.find((candidate) =>
  `${candidate.slug} ${candidate.name}`.toLowerCase().includes(projectNeedle.toLowerCase())
);
if (!project) throw new Error(`No project matches '${projectNeedle}'.`);

const detail = await getJson(`/api/projects/${project.id}`);
const candidates = detail.flows.filter((flow) => flow.status !== "OK");
const flows = onlyFlow ? candidates.filter((flow) => flow.code === onlyFlow) : candidates;
if (flows.length === 0) {
  console.log(`No hay flujos fuera de OK en '${project.name}'. Mapeá primero o pasá --flow.`);
  process.exit(0);
}

if (!key && !allowLocal) {
  console.error("Sin GROQ_API_KEY el motor local responde y no medís el router.");
  console.error("Pasá --key <clave>, exportá GROQ_API_KEY, o usá --local para probar el lazo local.");
  process.exit(2);
}

console.log(`${baseUrl} · proyecto '${project.name}' (id ${project.id}) · ${flows.length} flujo(s) fuera de OK\n`);

const rows = [];
for (const flow of flows) {
  process.stdout.write(`Reparando ${flow.code} (${flow.status})... `);
  const started = Date.now();
  const response = await fetch(`${baseUrl}/api/repairs/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ flowId: flow.id, model: "auto", groqApiKey: key || undefined }),
  });
  const elapsedMs = Date.now() - started;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.log(`HTTP ${response.status}: ${body?.error ?? "sin detalle"}`);
    continue;
  }
  const row = summarize(flow.id, flow.code, flow.name ?? "", body.repair ?? {}, elapsedMs);
  rows.push(row);
  console.log(`${row.status} · ${row.turns} turno(s) · ${row.totalTokens} tok (${row.cachedTokens} de caché)`);
  if (body.fallbackNote) console.log(`  aviso: ${body.fallbackNote}`);
}

if (rows.length > 0) {
  console.log("\nflujo  estado     turnos  tokens  caché  modelos                              veredictos      ms");
  for (const row of rows) {
    console.log(
      [
        row.code.padEnd(6),
        String(row.status).padEnd(10),
        String(row.turns).padEnd(7),
        String(row.totalTokens).padEnd(7),
        String(row.cachedTokens).padEnd(6),
        (row.models.join(",") || "-").padEnd(36),
        (row.gates.join(",") || "-").padEnd(15),
        String(row.durationMs),
      ].join("  ")
    );
    if (!flag("short") && row.summary) console.log(`        ${row.summary}`);
  }
}
