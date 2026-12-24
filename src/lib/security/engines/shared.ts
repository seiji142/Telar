import path from "node:path";
import type {
  SecurityConfidence,
  SecurityEvidence,
  SecurityFindingDraft,
  SecuritySeverity,
} from "../../../db/schema.ts";
import { isExcludedSastPath, maskSecret } from "../sast-rules.ts";
import { redactSecretsInText } from "../patch.ts";

export const SECURITY_DEPS_CODE = "SEC-05";
export const SECURITY_ENGINE_CODE = "SEC-06";

/** FNV-1a over normalized text: deterministic and never stores raw secrets. */
export function shortHash(text: string): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function parseJsonOutput(text: string, label: string): unknown {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) throw new Error(`La salida de ${label} está vacía.`);
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error(`La salida JSON de ${label} no es válida.`);
  }
}

export function truncateRedacted(value: unknown, max = 400): string {
  const text = typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
  const clean = redactSecretsInText(text).replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1))}…`;
}

export function stripHtml(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeEnginePath(rawPath: unknown, rootPath: string | undefined): string | null {
  if (typeof rawPath !== "string" || !rootPath) return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  const root = path.resolve(rootPath);
  const absolute = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(root, trimmed);
  const relative = path.relative(root, absolute);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  const posix = relative.replace(/\\/g, "/");
  if (posix.length > 500) return null;
  if (isExcludedSastPath(posix)) return null;
  return posix;
}

export function toPositiveLine(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

export function maskEngineSecret(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return maskSecret(value);
}

export function severityFromNpm(value: unknown): SecuritySeverity {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (normalized === "critical") return "critico";
  if (normalized === "high") return "alto";
  if (normalized === "moderate" || normalized === "medium") return "medio";
  if (normalized === "low" || normalized === "info") return "bajo";
  return "medio";
}

export function severityFromOsv(value: unknown): SecuritySeverity {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (normalized === "critical" || normalized === "critico") return "critico";
  if (normalized === "high" || normalized === "alto") return "alto";
  if (normalized === "moderate" || normalized === "medium" || normalized === "medio") return "medio";
  if (normalized === "low" || normalized === "bajo") return "bajo";
  return "medio";
}

export function severityFromSemgrep(value: unknown): SecuritySeverity {
  const normalized = String(value ?? "").trim().toUpperCase();
  if (normalized === "ERROR") return "alto";
  if (normalized === "WARNING") return "medio";
  return "bajo";
}

export function confidenceFromSemgrep(value: unknown): SecurityConfidence {
  return String(value ?? "").trim().toUpperCase() === "ERROR" ? "alta" : "media";
}

export interface DraftBase {
  findingKey: string;
  evidence: SecurityEvidence;
  filePath?: string | null;
  line?: number | null;
  route?: string | null;
}

export function makeDraft(input: {
  code: string;
  kind: string;
  severity: SecuritySeverity;
  confidence: SecurityConfidence;
  title: string;
  rationale: string;
  remediation: string;
  findingKey: string;
  filePath?: string | null;
  line?: number | null;
  route?: string | null;
  evidence: SecurityEvidence;
}): SecurityFindingDraft {
  return {
    code: input.code,
    kind: input.kind,
    severity: input.severity,
    confidence: input.confidence,
    title: input.title.slice(0, 180),
    rationale: input.rationale.slice(0, 900),
    remediation: input.remediation.slice(0, 900),
    filePath: input.filePath ?? null,
    line: input.line ?? null,
    route: input.route ?? null,
    findingKey: input.findingKey,
    evidence: input.evidence,
  };
}
