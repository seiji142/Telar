import type { SecurityFindingDraft, SecuritySeverity } from "../../../db/schema.ts";
import {
  SECURITY_ENGINE_CODE,
  makeDraft,
  maskEngineSecret,
  normalizeEnginePath,
  parseJsonOutput,
  shortHash,
  toPositiveLine,
  truncateRedacted,
} from "./shared.ts";
import type { EngineParserOptions } from "./osv.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function field(source: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    if (source[name] !== undefined && source[name] !== null) return source[name];
  }
  return undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

function scrubRawSecrets(value: string, rawSecrets: string[], masked: string | undefined): string {
  let output = value;
  for (const raw of rawSecrets) {
    if (raw.length >= 4 && output.includes(raw)) {
      output = output.split(raw).join(masked ?? "****");
    }
  }
  return truncateRedacted(output, 360);
}

export function parseGitleaksOutput(
  output: string,
  options: EngineParserOptions = {}
): SecurityFindingDraft[] {
  const parsed = parseJsonOutput(output, "gitleaks");
  let entries: unknown[];
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else {
    const root = record(parsed);
    if (Array.isArray(root.findings)) entries = root.findings;
    else throw new Error("La salida JSON de gitleaks no es un array de hallazgos.");
  }
  const maxFindings = Math.max(1, options.maxFindings ?? 200);
  const findings: SecurityFindingDraft[] = [];
  const engineVersion = options.engineVersion ?? "";
  const occurrence = new Map<string, number>();

  for (const rawEntry of entries) {
    if (findings.length >= maxFindings) break;
    const entry = record(rawEntry);
    const ruleId = truncateRedacted(text(field(entry, "RuleID", "ruleId", "rule_id")) || "gitleaks-rule", 120);
    const filePath = normalizeEnginePath(field(entry, "File", "file"), options.rootPath);
    if (!filePath) continue;
    const line = toPositiveLine(field(entry, "StartLine", "startLine", "line"));
    if (!line) continue;
    const rawSecret = text(field(entry, "Secret", "secret"));
    const rawMatch = text(field(entry, "Match", "match"));
    const maskedValue = maskEngineSecret(rawSecret || rawMatch);
    const descriptionRaw = text(field(entry, "Description", "description"));
    const description = scrubRawSecrets(
      descriptionRaw || `gitleaks detectó una posible credencial (${ruleId}).`,
      [rawSecret, rawMatch].filter(Boolean),
      maskedValue
    );
    const baseKey = `engine:gitleaks:${ruleId}:${filePath}:${shortHash(`${maskedValue ?? ""}|${description}`)}`;
    const count = (occurrence.get(baseKey) ?? 0) + 1;
    occurrence.set(baseKey, count);
    const findingKey = count > 1 ? `${baseKey}#${count}` : baseKey;
    const severity: SecuritySeverity = "alto";
    const snippet = maskedValue ? `valor enmascarado: ${maskedValue}` : "coincidencia redactada";
    findings.push(
      makeDraft({
        code: SECURITY_ENGINE_CODE,
        kind: "engine-secret",
        severity,
        confidence: "media",
        title: `gitleaks · ${description}`,
        rationale: `gitleaks detectó un posible secreto en ${filePath}:${line} (${ruleId}). El valor crudo no se guarda ni se muestra.`,
        remediation:
          "Rotar el secreto expuesto, moverlo a una variable de entorno o gestor de secretos y revisar el historial si el archivo fue versionado. Este slice no genera parche automático para motores externos.",
        findingKey,
        filePath,
        line,
        route: null,
        evidence: {
          rule: ruleId,
          engineRule: ruleId,
          engine: "gitleaks",
          engineVersion,
          knowledgeKey: "engine-secret",
          summary: `Posible secreto en ${filePath}:${line} (${ruleId}, valor enmascarado).`,
          ...(maskedValue ? { maskedValue } : {}),
          snippet,
          filePath,
          line,
        },
      })
    );
  }
  return findings;
}
