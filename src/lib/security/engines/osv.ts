import type { SecurityFindingDraft, SecuritySeverity } from "../../../db/schema.ts";
import {
  SECURITY_DEPS_CODE,
  makeDraft,
  parseJsonOutput,
  severityFromOsv,
  truncateRedacted,
} from "./shared.ts";

export interface EngineParserOptions {
  rootPath?: string;
  engineVersion?: string;
  maxFindings?: number;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const candidate = text(value);
    if (candidate) return candidate;
  }
  return "";
}

function severityOf(vulnerability: Record<string, unknown>): SecuritySeverity {
  const dbSpecific = record(vulnerability.database_specific);
  const direct = text(dbSpecific.severity) || text(vulnerability.severity);
  if (direct) return severityFromOsv(direct);
  for (const entry of array(vulnerability.severity)) {
    const severity = record(entry);
    const score = Number(text(severity.score));
    if (Number.isFinite(score) && score > 0 && score <= 10) {
      if (score >= 9) return "critico";
      if (score >= 7) return "alto";
      if (score >= 4) return "medio";
      return "bajo";
    }
  }
  for (const affected of array(vulnerability.affected)) {
    const ecosystemSpecific = record(record(affected).ecosystem_specific);
    const raw = text(ecosystemSpecific.severity);
    if (raw) return severityFromOsv(raw);
  }
  return "medio";
}

function fixedVersionOf(vulnerability: Record<string, unknown>, packageName: string): string {
  for (const affected of array(vulnerability.affected)) {
    const affectedRecord = record(affected);
    const pkg = record(affectedRecord.package);
    const affectedName = text(pkg.name);
    if (affectedName && affectedName !== packageName) continue;
    for (const range of array(affectedRecord.ranges)) {
      for (const event of array(record(range).events)) {
        const fixed = text(record(event).fixed);
        if (fixed) return fixed;
      }
    }
    const versions = array(affectedRecord.versions);
    if (versions.length > 0) {
      const last = text(versions[versions.length - 1]);
      if (last) return last;
    }
  }
  return "";
}

export function parseOsvOutput(
  output: string,
  options: EngineParserOptions = {}
): SecurityFindingDraft[] {
  const parsed = parseJsonOutput(output, "OSV-Scanner");
  const root = record(parsed);
  if (!Array.isArray(root.results)) {
    throw new Error("La salida JSON de OSV-Scanner no contiene results[].");
  }
  const maxFindings = Math.max(1, options.maxFindings ?? 200);
  const findings: SecurityFindingDraft[] = [];
  const seen = new Set<string>();
  const engineVersion = options.engineVersion ?? "";

  for (const resultEntry of root.results) {
    const result = record(resultEntry);
    const packages = array(result.packages);
    const flattened: Array<{ pkg: Record<string, unknown>; vuln: Record<string, unknown> }> = [];
    for (const packageEntry of packages) {
      const packageRecord = record(packageEntry);
      for (const vulnerability of array(packageRecord.vulnerabilities)) {
        flattened.push({
          pkg: record(packageRecord.package),
          vuln: record(vulnerability),
        });
      }
    }
    // Older OSV-Scanner layouts expose packages and a top-level vulns map.
    if (flattened.length === 0 && root.vulns && typeof root.vulns === "object") {
      const vulns = record(root.vulns);
      for (const packageEntry of packages) {
        const packageRecord = record(packageEntry);
        const pkg = record(packageRecord.package);
        for (const idValue of array(packageRecord.vulnerabilities)) {
          const id = text(idValue);
          const vuln = record(vulns[id]);
          if (id && Object.keys(vuln).length > 0) flattened.push({ pkg, vuln: { ...vuln, id } });
        }
        for (const idValue of array(packageRecord.groups)) {
          const group = record(idValue);
          for (const id of array(group.ids)) {
            const vuln = record(vulns[text(id)]);
            if (Object.keys(vuln).length > 0) flattened.push({ pkg, vuln: { ...vuln, id: text(id) } });
          }
        }
      }
    }

    for (const { pkg, vuln } of flattened) {
      if (findings.length >= maxFindings) return findings;
      const packageName = truncateRedacted(
        firstString(pkg.name, vuln.package && record(vuln.package).name),
        120
      );
      const packageVersion = truncateRedacted(
        firstString(pkg.version, vuln.package && record(vuln.package).version) || "desconocida",
        80
      );
      if (!packageName) continue;
      const advisoryId = truncateRedacted(firstString(vuln.id, array(vuln.aliases)[0]) || "OSV-SIN-ID", 80);
      const ecosystem = truncateRedacted(firstString(pkg.ecosystem) || "npm", 40);
      const findingKey = `deps:${ecosystem.toLowerCase()}:${packageName.toLowerCase()}@${packageVersion}:${advisoryId.toLowerCase()}`;
      if (seen.has(findingKey)) continue;
      seen.add(findingKey);
      const aliases = array(vuln.aliases)
        .slice(0, 10)
        .map((value) => truncateRedacted(text(value), 80))
        .filter(Boolean);
      const fixedVersion = truncateRedacted(fixedVersionOf(vuln, packageName), 80);
      const summary = truncateRedacted(firstString(vuln.summary, vuln.details) || `Vulnerabilidad ${advisoryId} en ${packageName}.`, 360);
      const severity = severityOf(vuln);
      findings.push(
        makeDraft({
          code: SECURITY_DEPS_CODE,
          kind: "deps-vulnerability",
          severity,
          confidence: "alta",
          title: `Dependencia vulnerable: ${packageName}@${packageVersion || "?"} (${advisoryId})`,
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
            engine: "osv-scanner",
            engineVersion,
            knowledgeKey: "deps-vulnerability",
            packageName,
            packageVersion: packageVersion || undefined,
            ecosystem,
            advisoryId,
            fixedVersion: fixedVersion || undefined,
            aliases: aliases.length > 0 ? aliases : undefined,
            summary,
            snippet: undefined,
          },
        })
      );
    }
  }
  return findings;
}
