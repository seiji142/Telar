import type { SecurityFindingDraft } from "../../../db/schema.ts";
import {
  SECURITY_ENGINE_CODE,
  confidenceFromSemgrep,
  makeDraft,
  normalizeEnginePath,
  parseJsonOutput,
  severityFromSemgrep,
  shortHash,
  toPositiveLine,
  truncateRedacted,
} from "./shared.ts";
import type { EngineParserOptions } from "./osv.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parseSemgrepOutput(
  output: string,
  options: EngineParserOptions = {}
): SecurityFindingDraft[] {
  const parsed = parseJsonOutput(output, "Semgrep");
  const root = record(parsed);
  if (!Array.isArray(root.results)) {
    throw new Error("La salida JSON de Semgrep no contiene results[].");
  }
  const maxFindings = Math.max(1, options.maxFindings ?? 200);
  const findings: SecurityFindingDraft[] = [];
  const engineVersion = options.engineVersion ?? "";
  const occurrence = new Map<string, number>();

  for (const rawResult of root.results) {
    if (findings.length >= maxFindings) break;
    const result = record(rawResult);
    const rawCheckId = truncateRedacted(text(result.check_id), 160);
    const telarMarker = ".telar.";
    const markerIndex = rawCheckId.indexOf(telarMarker);
    const checkId = markerIndex >= 0 ? rawCheckId.slice(markerIndex + 1) : rawCheckId;
    if (!checkId) continue;
    const filePath = normalizeEnginePath(result.path, options.rootPath);
    if (!filePath) continue;
    const start = record(result.start);
    const line = toPositiveLine(start.line);
    if (!line) continue;
    const extra = record(result.extra);
    const message = truncateRedacted(extra.message, 360) || `Regla ${checkId} reportada por Semgrep.`;
    const snippet = truncateRedacted(text(extra.lines) || message, 360);
    const severity = severityFromSemgrep(extra.severity);
    const confidence = confidenceFromSemgrep(extra.severity);
    const baseKey = `engine:semgrep:${checkId}:${filePath}:${shortHash(`${message}|${snippet}`)}`;
    const count = (occurrence.get(baseKey) ?? 0) + 1;
    occurrence.set(baseKey, count);
    const findingKey = count > 1 ? `${baseKey}#${count}` : baseKey;
    const title = truncateRedacted(message, 150) || `Hallazgo Semgrep (${checkId})`;
    findings.push(
      makeDraft({
        code: SECURITY_ENGINE_CODE,
        kind: "engine-sast",
        severity,
        confidence,
        title: `Semgrep · ${title}`,
        rationale: message,
        remediation: `Revisar la regla ${checkId} y aplicar la corrección sugerida por Semgrep en ${filePath}:${line}. Este slice no genera parche automático para motores externos.`,
        findingKey,
        filePath,
        line,
        route: null,
        evidence: {
          rule: checkId,
          engineRule: checkId,
          engine: "semgrep",
          engineVersion,
          knowledgeKey: "engine-sast",
          summary: `${title} en ${filePath}:${line}.`,
          snippet,
          filePath,
          line,
        },
      })
    );
  }
  return findings;
}
