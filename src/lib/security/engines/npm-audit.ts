import type { SecurityFindingDraft } from "../../../db/schema.ts";
import {
  SECURITY_DEPS_CODE,
  makeDraft,
  parseJsonOutput,
  severityFromNpm,
  shortHash,
  truncateRedacted,
} from "./shared.ts";
import type { EngineParserOptions } from "./osv.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

function advisoryIdFor(
  advisory: Record<string, unknown>,
  packageName: string,
  range: string,
  fallbackIndex: number
): string {
  const url = text(advisory.url);
  const explicit = /(GHSA-[a-z0-9-]+|CVE-\d{4}-\d+)/i.exec(url);
  if (explicit) return explicit[1];
  const source = text(advisory.source);
  if (source) return `NPM-${source}`;
  return `NPM-${packageName}-${shortHash(`${packageName}|${range}|${fallbackIndex}`)}`;
}

export function parseNpmAuditOutput(
  output: string,
  options: EngineParserOptions = {}
): SecurityFindingDraft[] {
  const parsed = parseJsonOutput(output, "npm audit");
  const root = record(parsed);
  if (!root.vulnerabilities || typeof root.vulnerabilities !== "object" || Array.isArray(root.vulnerabilities)) {
    throw new Error("La salida JSON de npm audit no contiene vulnerabilities{}.");
  }
  const maxFindings = Math.max(1, options.maxFindings ?? 200);
  const findings: SecurityFindingDraft[] = [];
  const seen = new Set<string>();
  const engineVersion = options.engineVersion ?? "";

  for (const [entryKey, rawEntry] of Object.entries(record(root.vulnerabilities))) {
    if (findings.length >= maxFindings) break;
    const entry = record(rawEntry);
    const packageName = truncateRedacted(text(entry.name) || entryKey, 120);
    if (!packageName) continue;
    const range = truncateRedacted(text(entry.range), 120);
    const packageVersion = truncateRedacted(text(entry.version) || range || "desconocida", 80);
    const severity = severityFromNpm(entry.severity);
    const fixAvailable = record(entry.fixAvailable);
    const fixedVersion = truncateRedacted(text(fixAvailable.version), 80);
    const viaEntries = array(entry.via);
    const advisories = viaEntries
      .map((entryVia) => record(entryVia))
      .filter((entryVia) => Object.keys(entryVia).length > 0);
    const fallbackVia = viaEntries.map((entryVia) => text(entryVia)).filter(Boolean);

    const candidates =
      advisories.length > 0
        ? advisories
        : [
            {
              title: fallbackVia.length > 0 ? `Vulnerabilidad transitiva vía ${fallbackVia.join(", ")}` : undefined,
              source: undefined,
            },
          ];

    for (let index = 0; index < candidates.length; index += 1) {
      if (findings.length >= maxFindings) break;
      const advisory = candidates[index];
      const advisoryId = advisoryIdFor(advisory, packageName, range, index);
      const findingKey = `deps:npm:${packageName.toLowerCase()}@${packageVersion}:${advisoryId.toLowerCase()}`;
      if (seen.has(findingKey)) continue;
      seen.add(findingKey);
      const advisoryTitle = truncateRedacted(text(advisory.title), 140);
      const summary = truncateRedacted(
        advisoryTitle || `Vulnerabilidad en dependencia ${packageName}${range ? ` (${range})` : ""}.`,
        360
      );
      findings.push(
        makeDraft({
          code: SECURITY_DEPS_CODE,
          kind: "deps-vulnerability",
          severity,
          confidence: "alta",
          title: `Dependencia vulnerable: ${packageName}@${packageVersion} (${advisoryId})`,
          rationale: summary,
          remediation: fixedVersion
            ? `Actualizar ${packageName} a ${fixedVersion} o superior y regenerar el lockfile; luego re-escanear.`
            : `Revisar el advisory ${advisoryId}, actualizar ${packageName} a una versión corregida y regenerar el lockfile.`,
          findingKey,
          filePath: null,
          line: null,
          route: null,
          evidence: {
            rule: advisoryId,
            engine: "npm-audit",
            engineVersion,
            knowledgeKey: "deps-vulnerability",
            packageName,
            packageVersion,
            ecosystem: "npm",
            advisoryId,
            fixedVersion: fixedVersion || undefined,
            summary,
          },
        })
      );
    }
  }
  return findings;
}
