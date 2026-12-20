import type { ProjectFileRecord, SecurityFindingDraft } from "../../db/schema.ts";
import {
  GENERIC_SECRET_RULE_ID,
  SAST_RULES,
  isCommentOnlyLine,
  isExcludedSastPath,
  isGenericSecretExcluded,
  maskSecret,
  type SastRule,
} from "./sast-rules.ts";

export type SastFileInput = Pick<ProjectFileRecord, "filePath" | "content">;

/** Short deterministic hash (FNV-1a) for normalization of a finding line. */
function shortHash(text: string): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function redactSecrets(line: string): string {
  let redacted = line;
  for (const rule of SAST_RULES) {
    if (!rule.secret) continue;
    const flags = rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`;
    const regex = new RegExp(rule.pattern.source, flags);
    redacted = redacted.replace(regex, (match, group1: string | undefined, group2: string | undefined) => {
      if (rule.id === GENERIC_SECRET_RULE_ID && typeof group1 === "string" && typeof group2 === "string") {
        return `${group1} = "${maskSecret(group2)}"`;
      }
      return maskSecret(match);
    });
  }
  return redacted;
}

interface LineMatch {
  rule: SastRule;
  match: RegExpExecArray;
}

function matchRule(rule: SastRule, line: string): RegExpExecArray | null {
  // Each line is tested with a fresh non-global copy so `lastIndex` never leaks.
  const flags = rule.pattern.flags.replace("g", "");
  const regex = new RegExp(rule.pattern.source, flags);
  return regex.exec(line);
}

export function scanSast(files: SastFileInput[]): SecurityFindingDraft[] {
  const findings: SecurityFindingDraft[] = [];
  for (const file of files) {
    if (!file.filePath || isExcludedSastPath(file.filePath)) continue;
    const lines = file.content.replace(/\r\n/g, "\n").split("\n");
    const occurrenceCounts = new Map<string, number>();
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (line.length > 2000) continue;
      if (isCommentOnlyLine(line)) continue;
      const lineNumber = index + 1;
      const matches: LineMatch[] = [];
      let lineHasSpecificSecret = false;

      for (const rule of SAST_RULES) {
        if (rule.id === GENERIC_SECRET_RULE_ID && lineHasSpecificSecret) continue;
        const match = matchRule(rule, line);
        if (!match) continue;
        if (rule.id === GENERIC_SECRET_RULE_ID) {
          const key = match[rule.keyGroup ?? 1] ?? "";
          const value = match[rule.valueGroup ?? 2] ?? "";
          if (!value || isGenericSecretExcluded(key, value)) continue;
        }
        matches.push({ rule, match });
        if (rule.secret && rule.id !== GENERIC_SECRET_RULE_ID) {
          lineHasSpecificSecret = true;
        }
      }

      for (const { rule, match } of matches) {
        let maskedValue: string | undefined;
        let snippet: string;
        if (rule.secret) {
          const value =
            rule.id === GENERIC_SECRET_RULE_ID
              ? match[rule.valueGroup ?? 2] ?? match[0]
              : match[0];
          maskedValue = maskSecret(value);
          snippet =
            rule.id === GENERIC_SECRET_RULE_ID
              ? `${match[rule.keyGroup ?? 1] ?? "secret"} = "${maskedValue}"`
              : maskedValue;
        } else {
          snippet = redactSecrets(line.trim()).slice(0, 240);
        }
        // Identity is rule + file + normalized line (with secrets redacted),
        // never the absolute line number: an unrelated patch that inserts
        // lines must not look like a brand-new critical finding.
        const identityLine = rule.secret ? redactSecrets(line) : redactSecrets(line.trim());
        const baseKey = `sast:${rule.id}:${file.filePath}:${shortHash(identityLine)}`;
        const occurrence = (occurrenceCounts.get(baseKey) ?? 0) + 1;
        occurrenceCounts.set(baseKey, occurrence);
        const findingKey = occurrence > 1 ? `${baseKey}#${occurrence}` : baseKey;

        findings.push({
          code: rule.code,
          kind: rule.kind,
          severity: rule.severity,
          confidence: rule.confidence,
          title: rule.title,
          rationale: rule.rationale,
          remediation: rule.remediation,
          filePath: file.filePath,
          line: lineNumber,
          route: null,
          findingKey,
          evidence: {
            summary: rule.secret
              ? `${rule.title} en ${file.filePath}:${lineNumber} (valor enmascarado).`
              : `${rule.title} en ${file.filePath}:${lineNumber}.`,
            filePath: file.filePath,
            line: lineNumber,
            patternId: rule.id,
            ...(maskedValue ? { maskedValue } : {}),
            snippet,
            rule: rule.id,
          },
        });
      }
    }
  }
  return findings;
}
