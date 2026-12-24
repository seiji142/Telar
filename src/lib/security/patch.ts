import type {
  SecurityFindingRecord,
  SecurityPatch,
  SecurityPatchTokens,
} from "../../db/schema.ts";
import { computeSimpleDiff } from "../diff.ts";
import { buildPassiveSourceEdit } from "./passive-source.ts";
import { maskSecret, SAST_RULES, type SastRule } from "./sast-rules.ts";

export interface SecurityPatchCandidate extends SecurityPatch {
  diff: string;
  secretInvolved: boolean;
}

export interface GeneratedSecurityPatch {
  candidate: SecurityPatchCandidate | null;
  provider: "security-local" | "groq-api-live";
  model: string;
  tokens: SecurityPatchTokens;
  failureReason?: string;
}

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_SECURITY_MODEL = "openai/gpt-oss-120b";
const HELPERS_MARKER = "qaEscapeHtml";

/**
 * Replaces PEM private-key blocks line by line: a truncated slice that starts
 * in the body (no BEGIN) or a block whose END is missing must not leak base64
 * key material into search blocks, diffs or provider prompts.
 */
function redactPemBlocks(text: string): string {
  const lines = text.split("\n");
  let inPem = false;
  const out = lines.map((line) => {
    const begins = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(line);
    const ends = /-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(line);
    if (inPem || begins) {
      if (begins) inPem = !ends;
      else if (ends) inPem = false;
      return "[REDACTED PRIVATE KEY]";
    }
    return line;
  });
  return out.join("\n");
}

/** Replaces every secret literal in free text with its masked form. */
export function redactSecretsInText(text: string): string {
  let redacted = redactPemBlocks(text);
  for (const rule of SAST_RULES) {
    if (!rule.secret) continue;
    if (rule.id === "private-key-pem") continue;
    const flags = rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`;
    const regex = new RegExp(rule.pattern.source, flags);
    redacted = redacted.replace(regex, (...args: unknown[]) => {
      const match = String(args[0] ?? "");
      if (rule.keyGroup && rule.valueGroup) {
        const hasGroups = typeof args[rule.keyGroup] === "string" && typeof args[rule.valueGroup] === "string";
        if (hasGroups) {
          const key = String(args[rule.keyGroup]);
          const value = String(args[rule.valueGroup]);
          return `${key} = "${maskSecret(value)}"`;
        }
      }
      return maskSecret(match);
    });
  }
  return redacted;
}

export function formatUnifiedDiff(filePath: string, before: string, after: string): string {
  const diff = computeSimpleDiff(before, after);
  const changed = diff.lines.findIndex((line) => line.type !== "context");
  if (changed < 0) return "";
  const out: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const included = new Set<number>();
  diff.lines.forEach((line, index) => {
    if (line.type !== "context") {
      for (let cursor = index - 2; cursor <= index + 2; cursor += 1) {
        if (cursor >= 0 && cursor < diff.lines.length) included.add(cursor);
      }
    }
  });
  let last = -2;
  for (let index = 0; index < diff.lines.length; index += 1) {
    if (!included.has(index)) continue;
    if (index > last + 1) out.push("@@ ... @@");
    const line = diff.lines[index];
    if (line.type === "context") out.push(` ${line.text}`);
    else if (line.type === "removed") out.push(`-${line.text}`);
    else out.push(`+${line.text}`);
    last = index;
  }
  return out.join("\n");
}

function toEnvName(variable: string | null | undefined): string {
  const normalized = (variable ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  if (!normalized || normalized === "VALUE" || normalized === "SECRET") return normalized || "SECRET_VALUE";
  return normalized;
}

function deriveVariableName(line: string, fallbackKey?: string): string {
  const declared = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line);
  if (declared) return declared[1];
  const keyPattern = /(?:^|[,{(\s])([A-Za-z_$][\w$]*)\s*[:=]\s*["']/.exec(line);
  if (keyPattern) return keyPattern[1];
  if (fallbackKey) return fallbackKey;
  return "SECRET_VALUE";
}

function lineOf(content: string, line: number | null | undefined): string | null {
  if (!line || !Number.isInteger(line) || line < 1) return null;
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (line > lines.length) return null;
  return lines[line - 1] ?? null;
}

function replaceLine(content: string, line: number, replacement: string): string {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  lines[line - 1] = replacement;
  return lines.join("\n");
}

function insertEscapeHelper(content: string, filePath: string): string {
  if (new RegExp(`(?:const|let|var|function)\\s+${HELPERS_MARKER}\\b`).test(content)) return content;
  const isTs = /\.t[sx]$/i.test(filePath);
  const helper = isTs
    ? `const ${HELPERS_MARKER} = (value: unknown): string => String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch));`
    : `const ${HELPERS_MARKER} = (value) => String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] || ch));`;
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let insertAt = 0;
  if (/^\s*["']use client["'];?\s*$/.test(lines[0] ?? "")) insertAt = 1;
  lines.splice(insertAt, 0, helper);
  return lines.join("\n");
}

function buildCandidate(
  filePath: string,
  beforeContent: string,
  afterContent: string,
  explanation: string,
  secretInvolved: boolean
): SecurityPatchCandidate | null {
  if (afterContent === beforeContent) return null;
  const diffResult = computeSimpleDiff(beforeContent, afterContent);
  if (diffResult.added === 0 && diffResult.removed === 0) return null;
  const redactedBefore = redactSecretsInText(beforeContent);
  const redactedAfter = redactSecretsInText(afterContent);
  const diff = formatUnifiedDiff(filePath, redactedBefore, redactedAfter);
  const beforeLines = redactedBefore.split("\n");
  const afterLines = redactedAfter.split("\n");
  let firstDiff = 0;
  while (firstDiff < beforeLines.length && firstDiff < afterLines.length && beforeLines[firstDiff] === afterLines[firstDiff]) {
    firstDiff += 1;
  }
  const searchBlock = beforeLines.slice(Math.max(0, firstDiff - 2), firstDiff + 3).join("\n");
  const replaceBlock = afterLines.slice(Math.max(0, firstDiff - 2), firstDiff + 3).join("\n");
  return {
    filePath,
    searchBlock,
    replaceBlock,
    beforeContent,
    afterContent,
    linesAdded: diffResult.added,
    linesRemoved: diffResult.removed,
    explanation,
    diff,
    secretInvolved,
  };
}

/**
 * Deterministic local remediation for high-signal findings. Never leaks the
 * secret in explanations or diffs; the gate later validates the result.
 */
export function buildLocalSecurityPatch(
  finding: Pick<SecurityFindingRecord, "kind" | "title" | "filePath" | "line" | "evidence" | "remediation">,
  filePath: string,
  content: string
): SecurityPatchCandidate | null {
  if (finding.kind.startsWith("deps") || finding.kind.startsWith("engine")) return null;
  if (!finding.line) return null;
  const normalized = content.replace(/\r\n/g, "\n");
  const targetLine = lineOf(normalized, finding.line);
  if (targetLine === null) return null;
  const patternId = String(finding.evidence?.patternId ?? "");
  const kind = finding.kind;

  if (kind === "sast-secret") {
    // A private key is a multi-line PEM block: replacing only its header would
    // leave the key body on disk and hide it from the next scan. Refuse the
    // local transform instead of producing a false fix.
    if (patternId === "private-key-pem" || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(targetLine)) {
      return null;
    }
    let replaced = targetLine;
    let changed = false;
    const fallbackKey =
      patternId === "generic-secret-assignment"
        ? /([A-Za-z_$][\w$]*)\s*[:=]\s*["']/.exec(targetLine)?.[1]
        : undefined;
    const variable =
      patternId === "generic-secret-assignment" && fallbackKey
        ? fallbackKey
        : deriveVariableName(targetLine, fallbackKey);
    const envName = toEnvName(variable);
    const quotedSecretRegex = /(["'`])((?:\\.|(?!\1)[^\\])*?)\1/g;
    const ruleMatches = (rule: SastRule, value: string) =>
      new RegExp(rule.pattern.source, rule.pattern.flags.replace("g", "")).test(value);
    const hasSecretToken = (value: string) =>
      SAST_RULES.some(
        (rule) => rule.secret && rule.id !== "generic-secret-assignment" && ruleMatches(rule, value)
      );

    // Generic assignment (`password = "..."`, `apiKey: "..."`): replace the
    // literal while keeping the key and the `:`/`=` separator valid.
    const genericMatch =
      /(\b(?:api[_-]?key|secret|token|password|passwd|pwd)\b)(\s*[:=]\s*)(["'])([^"']{8,})\3/i.exec(
        targetLine
      );
    if (genericMatch) {
      const value = genericMatch[4];
      const excluded = /^(?:process\.env|import\.meta\.env|example|placeholder|changeme|change-me|your[_-]|xxx+|dummy|fake|sample|test-key)/i.test(
        value
      );
      if (!excluded) {
        replaced = targetLine.replace(
          genericMatch[0],
          `${genericMatch[1]}${genericMatch[2]}process.env.${envName}`
        );
      }
    }
    // Specific token (`sk_live_...`, AWS, GitHub, PEM...): replace the whole
    // quoted literal that contains it, otherwise quotes would turn the result
    // into the inert string `"process.env.KEY"`.
    if (replaced === targetLine) {
      replaced = targetLine.replace(quotedSecretRegex, (whole, _quote: string, inner: string) => {
        if (!hasSecretToken(inner)) return whole;
        return `process.env.${envName}`;
      });
    }
    if (replaced !== targetLine) changed = true;
    if (!changed) {
      for (const rule of SAST_RULES) {
        if (!rule.secret) continue;
        const flags = rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`;
        const regex = new RegExp(rule.pattern.source, flags);
        replaced = replaced.replace(regex, () => `process.env.${envName}`);
        if (replaced !== targetLine) changed = true;
      }
    }
    if (!changed || replaced === targetLine) return null;
    const afterContent = replaceLine(normalized, finding.line, replaced);
    const explanation = `Mover el secreto a la variable de entorno ${envName} (process.env.${envName}) y rotar la clave expuesta. No se intenta rotar automáticamente.`;
    return buildCandidate(filePath, normalized, afterContent, explanation, true);
  }

  if (kind === "passive") {
    const edit = buildPassiveSourceEdit(
      {
        kind: finding.kind,
        title: finding.title,
        evidence: (finding.evidence ?? {}) as SecurityFindingRecord["evidence"],
      },
      filePath,
      normalized
    );
    if (!edit) return null;
    return buildCandidate(filePath, normalized, edit.afterContent, edit.explanation, false);
  }

  if (kind === "sast-pattern") {
    if (patternId === "inner-html-assignment" || /\.innerHTML\s*=/.test(targetLine)) {
      const replaced = targetLine.replace(/\.innerHTML(\s*)=/, ".textContent$1=");
      if (replaced !== targetLine) {
        return buildCandidate(
          filePath,
          normalized,
          replaceLine(normalized, finding.line, replaced),
          "Reemplazar .innerHTML por .textContent para que el contenido se trate como texto y no como HTML.",
          false
        );
      }
    }
    if (patternId === "eval-usage" || /\beval\s*\(/.test(targetLine)) {
      const replaced = targetLine.replace(/\beval\s*\(/, "JSON.parse(");
      if (replaced !== targetLine) {
        return buildCandidate(
          filePath,
          normalized,
          replaceLine(normalized, finding.line, replaced),
          "Reemplazar eval() por JSON.parse para eliminar la ejecución dinámica de código.",
          false
        );
      }
    }
    return null;
  }

  if (kind === "xss-reflected") {
    const param = String(finding.evidence?.request && typeof finding.evidence.request === "object"
      ? Object.keys((finding.evidence.request as { query?: Record<string, string> }).query ?? {})[0] ?? ""
      : "");
    if (param && targetLine.includes(`\${${param}}`)) {
      const replaced = targetLine.split(`\${${param}}`).join(`\${${HELPERS_MARKER}(${param})}`);
      if (replaced !== targetLine) {
        let afterContent = replaceLine(normalized, finding.line, replaced);
        afterContent = insertEscapeHelper(afterContent, filePath);
        return buildCandidate(
          filePath,
          normalized,
          afterContent,
          `Escapar el parámetro "${param}" con ${HELPERS_MARKER} antes de interpolarlo en HTML.`,
          false
        );
      }
    }
    if (/\.innerHTML\s*=/.test(targetLine)) {
      const replaced = targetLine.replace(/\.innerHTML(\s*)=/, ".textContent$1=");
      if (replaced !== targetLine) {
        return buildCandidate(
          filePath,
          normalized,
          replaceLine(normalized, finding.line, replaced),
          "Reemplazar .innerHTML por .textContent para que el parámetro se trate como texto.",
          false
        );
      }
    }
    return null;
  }

  return null;
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const raw = (fenced ? fenced[1] : text).trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function requestGroqSecurityPatch(input: {
  finding: Pick<SecurityFindingRecord, "kind" | "title" | "rationale" | "remediation" | "filePath" | "line" | "evidence">;
  filePath: string;
  content: string;
  apiKey: string;
  fetchImpl: typeof fetch;
}): Promise<GeneratedSecurityPatch> {
  const line = input.finding.line ?? 1;
  const maskedFull = redactSecretsInText(input.content).replace(/\r\n/g, "\n");
  const lines = maskedFull.split("\n");
  const start = Math.max(1, line - 4);
  const end = Math.min(lines.length, line + 4);
  const snippet = lines.slice(start - 1, end).join("\n");
  const maskedEvidence = redactSecretsInText(JSON.stringify(input.finding.evidence)).slice(0, 800);
  const userPrompt = [
    `Hallazgo: ${input.finding.title}`,
    `Tipo: ${input.finding.kind}`,
    `Archivo: ${input.filePath}:${line}`,
    `Evidencia (enmascarada): ${maskedEvidence}`,
    `Remediación esperada: ${input.finding.remediation}`,
    `Fragmento actual (secretos enmascarados):\n${snippet}`,
    "Devolvé SOLO JSON {\"search\":\"...\",\"replace\":\"...\",\"explanation\":\"...\"} con un bloque search exacto para reemplazar por replace. No generes payloads ofensivos ni incluyas secretos.",
  ].join("\n");
  const body = JSON.stringify({
    model: GROQ_SECURITY_MODEL,
    messages: [
      {
        role: "system",
        content:
          "Eres un ingeniero de seguridad que propone parches quirúrgicos de remediación. Respondés JSON estricto y nunca incluyes credenciales ni payloads de ataque.",
      },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.1,
    max_tokens: 900,
    reasoning_effort: "low",
  });
  try {
    const response = await input.fetchImpl(GROQ_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${input.apiKey}` },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      return {
        candidate: null,
        provider: "groq-api-live",
        model: GROQ_SECURITY_MODEL,
        tokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        failureReason: `Groq respondió ${response.status}.`,
      };
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const tokens: SecurityPatchTokens = {
      promptTokens: Number(data.usage?.prompt_tokens ?? 0),
      completionTokens: Number(data.usage?.completion_tokens ?? 0),
      totalTokens: Number(data.usage?.prompt_tokens ?? 0) + Number(data.usage?.completion_tokens ?? 0),
    };
    const text = data.choices?.[0]?.message?.content ?? "";
    const parsed = extractJsonObject(text);
    const search = typeof parsed?.search === "string" ? parsed.search : "";
    const replace = typeof parsed?.replace === "string" ? parsed.replace : "";
    const explanation = typeof parsed?.explanation === "string" ? parsed.explanation : "";
    const beforeContent = input.content.replace(/\r\n/g, "\n");
    const normalizedSearch = search.replace(/\r\n/g, "\n");
    const normalizedReplace = replace.replace(/\r\n/g, "\n");
    if (!normalizedSearch || !normalizedReplace || !beforeContent.includes(normalizedSearch)) {
      return {
        candidate: null,
        provider: "groq-api-live",
        model: GROQ_SECURITY_MODEL,
        tokens,
        failureReason: "El parche del modelo no coincide con el archivo auditado.",
      };
    }
    const afterContent = beforeContent.replace(normalizedSearch, normalizedReplace);
    const candidate = buildCandidate(
      input.filePath,
      beforeContent,
      afterContent,
      explanation || "Parche de seguridad propuesto por el agente.",
      false
    );
    return {
      candidate,
      provider: "groq-api-live",
      model: GROQ_SECURITY_MODEL,
      tokens,
      ...(candidate ? {} : { failureReason: "El parche no cambió el archivo." }),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      candidate: null,
      provider: "groq-api-live",
      model: GROQ_SECURITY_MODEL,
      tokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      failureReason: `Error llamando a Groq: ${message.slice(0, 160)}`,
    };
  }
}

/**
 * Deterministic local patch first. The provider is only consulted for
 * non-secret findings when no safe local transform exists and a key is set;
 * secrets never leave the machine.
 */
export async function generateSecurityPatch(input: {
  finding: Pick<
    SecurityFindingRecord,
    "kind" | "title" | "rationale" | "remediation" | "filePath" | "line" | "evidence"
  >;
  filePath: string;
  content: string;
  groqApiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<GeneratedSecurityPatch> {
  const local = buildLocalSecurityPatch(input.finding, input.filePath, input.content);
  if (local) {
    return {
      candidate: local,
      provider: "security-local",
      model: "deterministic",
      tokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }
  const isSecret = input.finding.kind === "sast-secret";
  const isPassive = input.finding.kind === "passive";
  const isEngine =
    input.finding.kind.startsWith("deps") || input.finding.kind.startsWith("engine");
  const apiKey = (input.groqApiKey ?? process.env.GROQ_API_KEY ?? "").trim();
  if (isSecret || isPassive || isEngine || !apiKey) {
    return {
      candidate: null,
      provider: "security-local",
      model: "deterministic",
      tokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      failureReason: isEngine
        ? "Los hallazgos de dependencias y motores locales externos son diagnóstico en este slice; Proponer parche está deshabilitado y no se envían al proveedor."
        : isSecret
          ? "Un secreto no se envía al proveedor; no hay transformación local segura para este hallazgo."
          : isPassive
            ? "No hay transformación local segura para este hallazgo pasivo; CORS/mixed content o patrones no soportados no se envían al proveedor."
            : "No hay transformación local determinista para este hallazgo y GROQ_API_KEY no está configurada.",
    };
  }
  return requestGroqSecurityPatch({
    finding: input.finding,
    filePath: input.filePath,
    content: input.content,
    apiKey,
    fetchImpl: input.fetchImpl ?? fetch,
  });
}
