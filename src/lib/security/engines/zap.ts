import type { SecurityFindingDraft, SecuritySeverity } from "../../../db/schema.ts";
import { validateLoopbackUrl } from "../scope.ts";
import {
  SECURITY_ENGINE_CODE,
  makeDraft,
  parseJsonOutput,
  stripHtml,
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

function severityFromRisk(value: string): SecuritySeverity | null {
  const risk = value.trim();
  if (risk === "3") return "alto";
  if (risk === "2") return "medio";
  if (risk === "1") return "bajo";
  return null;
}

export function parseZapBaselineOutput(
  output: string,
  options: EngineParserOptions = {}
): SecurityFindingDraft[] {
  const parsed = parseJsonOutput(output, "ZAP baseline");
  const root = record(parsed);
  if (!Array.isArray(root.site)) {
    throw new Error("La salida JSON de ZAP baseline no contiene site[].");
  }
  const maxFindings = Math.max(1, options.maxFindings ?? 200);
  const findings: SecurityFindingDraft[] = [];
  const engineVersion = options.engineVersion ?? "";
  const occurrence = new Map<string, number>();

  for (const rawSite of root.site) {
    if (findings.length >= maxFindings) break;
    const site = record(rawSite);
    const siteName = text(site["@name"]);
    for (const rawAlert of array(site.alerts)) {
      if (findings.length >= maxFindings) break;
      const alert = record(rawAlert);
      const pluginId = truncateRedacted(text(alert.pluginid) || text(alert.pluginId) || "zap", 80);
      const riskCode = text(alert.riskcode) || text(alert.riskCode) || "1";
      const severity = severityFromRisk(riskCode);
      if (!severity) continue;
      const alertName = truncateRedacted(text(alert.name), 150) || `Alerta ZAP ${pluginId}`;
      const description =
        truncateRedacted(stripHtml(alert.desc ?? alert.description), 420) ||
        `ZAP baseline reportó ${alertName} (${pluginId}).`;
      const solution =
        truncateRedacted(stripHtml(alert.solution), 420) ||
        `Revisar y aplicar la recomendación de ZAP para ${alertName} (${pluginId}). Este slice no genera parche automático para motores externos.`;
      const instances = array(alert.instances);
      const effectiveInstances = instances.length > 0 ? instances : [{ uri: siteName, method: "GET", param: "" }];
      for (const rawInstance of effectiveInstances) {
        if (findings.length >= maxFindings) break;
        const instance = record(rawInstance);
        const rawUri = text(instance.uri) || siteName;
        if (!rawUri) continue;
        let resolvedUri: string;
        try {
          resolvedUri = new URL(rawUri, siteName || "http://127.0.0.1/").toString();
        } catch {
          continue;
        }
        const validation = validateLoopbackUrl(resolvedUri);
        if (!validation.ok) continue;
        const url = validation.url;
        const method = truncateRedacted((text(instance.method) || "GET").toUpperCase(), 16);
        const param = truncateRedacted(text(instance.param), 120);
        const route = truncateRedacted(url.pathname || "/", 300) || "/";
        const baseKey = `engine:zap:${pluginId}:${route}:${method}:${param}`;
        const count = (occurrence.get(baseKey) ?? 0) + 1;
        occurrence.set(baseKey, count);
        const findingKey = count > 1 ? `${baseKey}#${count}` : baseKey;
        const requestUrl = `${url.origin}${url.pathname}`;
        findings.push(
          makeDraft({
            code: SECURITY_ENGINE_CODE,
            kind: "engine-zap",
            severity,
            confidence: "media",
            title: `ZAP baseline · ${alertName}`,
            rationale: description,
            remediation: solution,
            findingKey,
            filePath: null,
            line: null,
            route,
            evidence: {
              rule: pluginId,
              engineRule: pluginId,
              engine: "zap-baseline",
              engineVersion,
              knowledgeKey: "engine-zap",
              pluginId,
              summary: `${alertName} en ${route}${param ? ` (${param})` : ""}.`,
              request: { method, url: requestUrl },
            },
          })
        );
      }
    }
  }
  return findings;
}
